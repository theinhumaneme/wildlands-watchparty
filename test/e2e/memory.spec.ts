import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectPlaying, fixture, openRoom, seekTo } from "./room";

const LARGE = "large.mkv";

test("memory stays bounded from one end of a file over 4 GB to the other", async ({ browser }) => {
  test.skip(!existsSync(fixture(LARGE)), "Run `npm run fixtures -- --large` first");
  test.setTimeout(240_000);
  const { host, guest } = await openRoom(browser, LARGE, (page) =>
    page.addInitScript(() => {
      const store = window as unknown as { appendedBytes: number };
      store.appendedBytes = 0;
      const append = SourceBuffer.prototype.appendBuffer;
      SourceBuffer.prototype.appendBuffer = function (data) {
        append.call(this, data);
        store.appendedBytes += data.byteLength;
      };
    }),
  );
  const cdp = await browser.newBrowserCDPSession();
  const guestCdp = await guest.context().newCDPSession(guest);
  /**
   * In MB: what the guest's page still holds after garbage collection, the resident memory of the largest page
   * process, and that of all browser processes together.
   */
  const memory = async () => {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const sizes = processInfo.map(({ id, type }) => {
      const kilobytes = Number(execFileSync("ps", ["-o", "rss=", "-p", String(id)], { encoding: "utf8" }));
      return { type, megabytes: Math.round(kilobytes / 1024) };
    });
    await guestCdp.send("HeapProfiler.collectGarbage");
    const heap = await guestCdp.send("Runtime.getHeapUsage");
    return {
      held: Math.round((heap.usedSize + heap.backingStorageSize) / 2 ** 20),
      page: Math.max(...sizes.filter(({ type }) => type === "renderer").map(({ megabytes }) => megabytes)),
      all: sizes.reduce((total, { megabytes }) => total + megabytes, 0),
    };
  };
  const received = () => guest.evaluate(() => (window as unknown as { appendedBytes: number }).appendedBytes / 2 ** 20);

  const duration = await guest.locator("video").evaluate((video: HTMLVideoElement) => video.duration);
  await host.getByRole("button", { name: "Play" }).click();
  await expectPlaying(guest);

  const log: string[] = [];
  const samples: Awaited<ReturnType<typeof memory>>[] = [];
  const sample = async (label: string) => {
    samples.push(await memory());
    const { held, page, all } = samples.at(-1)!;
    log.push(`${label}: held ${held} MB, page ${page} MB, all ${all} MB, received ${Math.round(await received())} MB`);
  };
  await sample("start");

  const steps = 48;
  for (let i = 1; i <= steps; i++) {
    await seekTo(host, Math.round(((duration - 20) * i) / steps));
    await expectPlaying(guest);
    await guest.waitForTimeout(1500);
    if (i % 6 === 0) {
      await sample(`${Math.round((100 * i) / steps)}% through`);
    }
  }
  console.log(log.join("\n"));

  // Everything the page holds should level off, however much of the film has gone through it
  expect(await received()).toBeGreaterThan(2500);
  const half = samples.length / 2;
  const peak = (part: typeof samples, key: "page" | "held") => Math.max(...part.map((entry) => entry[key]));
  expect(peak(samples.slice(half), "held")).toBeLessThan(200);
  expect(peak(samples.slice(half), "page")).toBeLessThan(peak(samples.slice(0, half), "page") * 1.25);
});
