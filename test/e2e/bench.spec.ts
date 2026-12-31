/**
 * Measures what the app costs, and which functions cost it. It only runs when asked, with a readable build:
 *   npx vite build --minify false && npx wrangler dev --port 8799
 *   BENCH=1 npx playwright test bench --project=chrome --workers=1
 */
import { test, type Browser, type CDPSession, type Page } from "@playwright/test";
import { press } from "./people";
import {
  askToJoin,
  currentTime,
  expectInRoom,
  fixture,
  letIn,
  openEmpty,
  openFilm,
  openPage,
  pickFilm,
  seekTo,
} from "./room";

test.skip(!process.env.BENCH, "Only when asked");
test.setTimeout(180_000);
// Whatever is left open would count as the next one's work
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

async function profiler(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
  return cdp;
}
const metrics = async (cdp: CDPSession): Promise<Record<string, number>> =>
  Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));

/** Prints how busy the page's main thread was, and with which functions. */
async function measure<T>(label: string, cdp: CDPSession, work: () => Promise<T>): Promise<T> {
  const before = await metrics(cdp);
  await cdp.send("Profiler.start");
  const startedAt = performance.now();
  const result = await work();
  const took = performance.now() - startedAt;
  const { profile } = await cdp.send("Profiler.stop");
  const after = await metrics(cdp);
  const share = (name: string) => `${(((after[name]! - before[name]!) * 1e5) / took).toFixed(1)}%`;
  const lines = [
    `${label}: ${(took / 1000).toFixed(2)} s, main thread ${share("TaskDuration")} busy (script ${share("ScriptDuration")}, ` +
      `style ${share("RecalcStyleDuration")}, layout ${share("LayoutDuration")}), ${(after.JSHeapUsedSize! / 1e6).toFixed(0)} MB of objects`,
  ];
  const self = new Map<number, number>();
  profile.samples!.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + profile.timeDeltas![i]!));
  const byName = new Map<string, number>();
  for (const { id, callFrame } of profile.nodes) {
    const name = `${callFrame.functionName || "(anonymous)"}:${callFrame.lineNumber + 1}`;
    byName.set(name, (byName.get(name) ?? 0) + (self.get(id) ?? 0));
  }
  const top = [...byName].filter(([name]) => !/^\((idle|program|root)/.test(name)).sort((a, b) => b[1] - a[1]);
  top.slice(0, 9).forEach(([name, time]) => lines.push(`    ${(time / took / 10).toFixed(2)}%  ${name}`));
  console.log(lines.join("\n"));
  return result;
}

const ahead = (page: Page) =>
  page.locator("#root video").evaluate(({ buffered, currentTime }: HTMLVideoElement) => {
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime + 0.1 && currentTime < buffered.end(i)) {
        return buffered.end(i) - currentTime;
      }
    }
    return 0;
  });
async function until(check: () => Promise<boolean>): Promise<number> {
  const startedAt = performance.now();
  while (!(await check())) {
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return performance.now() - startedAt;
}
async function join(browser: Browser, host: Page, link: string, name: string): Promise<Page> {
  const guest = await openPage(browser, name);
  await askToJoin(guest, link, name);
  await letIn(host, name);
  await expectInRoom(guest);
  return guest;
}
const everyoneIs = async (pages: Page[], check: (page: Page) => Promise<boolean>) =>
  (await Promise.all(pages.map(check))).every(Boolean);

test("opening the page", async ({ browser }) => {
  const page = await openPage(browser, "visitor");
  const cdp = await profiler(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  let bytes = 0;
  cdp.on("Network.loadingFinished", ({ encodedDataLength }) => (bytes += encodedDataLength));
  await measure("opening the page on a 4x slower computer", cdp, async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create room" }).waitFor();
  });
  const paint = await page.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime);
  console.log(`    ${(bytes / 1000).toFixed(0)} kB downloaded, first paint after ${paint?.toFixed(0)} ms`);
});

for (const film of ["long.mkv", "h264-dts-long.mkv", "large.mkv"]) {
  test(`starting ${film}`, async ({ browser }) => {
    const host = await openPage(browser, "host");
    await openEmpty(host);
    const cdp = await profiler(host);
    await measure(`starting ${film}`, cdp, async () => {
      await pickFilm(host, fixture(film));
      await until(async () => (await ahead(host)) > 5);
    });
    await press(host, "Play");
    await until(async () => (await currentTime(host)) > 1);
    await measure(`playing ${film} alone`, cdp, () => host.waitForTimeout(6000));
    // All of the browser, with its drawing and decoding, and what's left without the glow behind the film
    const everything = await browser.newBrowserCDPSession();
    const spent = async () => {
      const { processInfo } = await everything.send("SystemInfo.getProcessInfo");
      return Object.fromEntries(processInfo.map(({ type, id, cpuTime }) => [`${type} ${id}`, cpuTime]));
    };
    for (const hidden of ["nothing", ".glow"]) {
      const style = await host.addStyleTag({ content: `${hidden} { display: none !important }` });
      const before = await spent();
      await host.waitForTimeout(5000);
      const used = Object.entries(await spent()).map(([name, time]) => [
        name.split(" ")[0],
        time - (before[name] ?? 0),
      ]);
      const text = used
        .filter(([, time]) => Number(time) > 0.05)
        .map(([name, time]) => `${name} ${(Number(time) * 20).toFixed(0)}%`);
      console.log(`    processor use, hiding ${hidden}: ${text.join(", ")}`);
      await style.evaluate((element) => (element as HTMLElement).remove());
    }
    await seekTo(host, 100);
    const took = await until(async () => (await currentTime(host)) > 100.1);
    console.log(`    a skip took ${took.toFixed(0)} ms`);
  });
}

test("sending a 36 Mbps film", async ({ browser }) => {
  const host = await openPage(browser, "host");
  const link = await openFilm(host, "large.mkv");
  const guest = await join(browser, host, link, "Ana");
  await until(async () => (await ahead(guest)) > 10);
  const [ofHost, ofGuest] = [await profiler(host), await profiler(guest)];
  const took = await measure("host sends a 36 Mbps film", ofHost, () =>
    measure("guest receives it", ofGuest, async () => {
      await seekTo(host, 300);
      return until(async () => (await currentTime(guest)) > 299 && (await ahead(guest)) > 14);
    }),
  );
  console.log(`    14 s of film (63 MB) in ${(took / 1000).toFixed(2)} s, ${((63 * 8000) / took).toFixed(0)} Mbps`);
});

test("ten people", async ({ browser }) => {
  const host = await openPage(browser, "host");
  const link = await openFilm(host, "long.mkv");
  const guests: Page[] = [];
  for (const name of ["Ana", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Ida", "Jo"]) {
    guests.push(await join(browser, host, link, name));
  }
  await until(() => everyoneIs(guests, async (page) => (await ahead(page)) > 5));
  await press(host, "Play");
  await until(async () => (await currentTime(guests[8]!)) > 5);
  const [ofHost, ofGuest] = [await profiler(host), await profiler(guests[0]!)];
  await measure("host, with ten people", ofHost, () =>
    measure("a guest, with ten people", ofGuest, () => host.waitForTimeout(8000)),
  );
  await seekTo(host, 400);
  const took = await until(() => everyoneIs(guests, async (page) => (await currentTime(page)) > 400.3));
  console.log(`    after a skip everyone played on within ${took.toFixed(0)} ms`);
});

test("finding subtitles", async ({ browser }) => {
  test.skip(!process.env.SUBTITLED, "Set SUBTITLED to a large film with subtitles");
  const host = await openPage(browser, "host");
  await openEmpty(host);
  const cdp = await profiler(host);
  await measure("finding subtitles", cdp, async () => {
    await pickFilm(host, process.env.SUBTITLED!);
    const progress = host.getByText("Finding subtitles");
    await progress.waitFor();
    await progress.waitFor({ state: "hidden", timeout: 120_000 });
  });
});
