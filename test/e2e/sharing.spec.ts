import { expect, test, type Browser, type Page } from "@playwright/test";
import { person, press } from "./people";
import { askToJoin, currentTime, expectInRoom, expectPlaying, letIn, openFilm, openPage, seekTo } from "./room";

/** 1.4 Mbps, of which guests keep only the next 30 seconds. */
const FILM = "h264-dts-long.mkv";
const NINE = ["Ana", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Ida", "Jo"];

type Counted = { sent: number; spoil: boolean };

/** Counts the film bytes a page sends, limits how fast it may, and lets a test spoil them. */
const limitUpload = (megabits: number) => (page: Page) =>
  page.addInitScript(
    (bytesPerSecond) => {
      const store = window as unknown as Counted;
      store.sent = 0;
      store.spoil = false;
      let freeAt = 0;
      const queue: (() => void)[] = []; // Timers alone could swap two messages
      const waiting = new WeakMap<RTCDataChannel, number>();
      const { send } = RTCDataChannel.prototype;
      const { get } = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, "bufferedAmount")!;
      Object.defineProperty(RTCDataChannel.prototype, "bufferedAmount", {
        get(this: RTCDataChannel) {
          return (get!.call(this) as number) + (waiting.get(this) ?? 0);
        },
      });
      RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
        const size = (data as Uint8Array).byteLength;
        if (this.label !== "film" || !size) {
          return send.call(this, data);
        }
        if (store.spoil && size > 100) {
          (data as Uint8Array)[50]! ^= 1;
        }
        const now = performance.now();
        freeAt = Math.max(freeAt, now) + (size / bytesPerSecond) * 1000;
        const before = waiting.get(this) ?? 0;
        waiting.set(this, before + size);
        queue.push(() => {
          const left = waiting.get(this)! - size;
          waiting.set(this, left);
          store.sent += size;
          if (this.readyState === "open") {
            send.call(this, data);
            if (left <= this.bufferedAmountLowThreshold) {
              this.dispatchEvent(new Event("bufferedamountlow"));
            }
          }
        });
        setTimeout(() => queue.shift()!(), freeAt - now);
      };
    },
    (megabits * 1e6) / 8,
  );
const sent = (page: Page) => page.evaluate(() => (window as unknown as Counted).sent);

async function openLimitedRoom(browser: Browser, names: string[], hostUpload = 8, guestUpload = 4) {
  const host = await openPage(browser, "host", limitUpload(hostUpload));
  const link = await openFilm(host, FILM);
  const guests = new Map<string, Page>();
  for (const name of names) {
    const guest = await openPage(browser, name, limitUpload(guestUpload));
    await askToJoin(guest, link, name);
    await letIn(host, name);
    await expectInRoom(guest);
    guests.set(name, guest);
  }
  for (const page of [host, ...guests.values()]) {
    await page.getByText("Advanced info", { exact: true }).click();
  }
  return { host, guests, everyone: [host, ...guests.values()] };
}

/** From whom each guest gets the film, as their own page says. */
async function origins(host: Page): Promise<Map<string, string>> {
  const rows = await host.getByRole("table").getByRole("row").allInnerTexts();
  return new Map(
    rows
      .slice(1)
      .map((row) => row.split("\t").map((cell) => cell.trim()))
      .map((cells) => [cells[0]!, cells[4]!]),
  );
}
const fromHost = async (host: Page) => [...(await origins(host)).values()].filter((from) => from === "Hana").length;
const everyoneReady = async (host: Page, names: Iterable<string>) => {
  for (const name of names) {
    await expect(person(host, name)).not.toContainText("loading", { timeout: 60_000 });
  }
};
/** Skips ahead, and says how long it takes until everyone plays on. */
async function timeSkip(everyone: Page[], position: number): Promise<number> {
  const startedAt = Date.now();
  await seekTo(everyone[0]!, position);
  await Promise.all(
    everyone.map((page) => expect.poll(() => currentTime(page), { timeout: 60_000 }).toBeGreaterThan(position + 1.5)),
  );
  return (Date.now() - startedAt) / 1000;
}

test("with ten people, others take over most of the host's upload", async ({ browser }) => {
  test.setTimeout(300_000);
  const { host, guests, everyone } = await openLimitedRoom(browser, NINE);
  await everyoneReady(host, NINE);
  await press(host, "Play");
  await Promise.all(everyone.map((page) => expectPlaying(page, 30_000)));
  await expect.poll(() => fromHost(host), { timeout: 40_000 }).toBeLessThanOrEqual(3);

  const before = await Promise.all(everyone.map(sent));
  await host.waitForTimeout(20_000);
  const [byHost, ...byGuests] = (await Promise.all(everyone.map(sent))).map((now, i) => now - before[i]!);
  const share = byHost! / (byHost! + byGuests.reduce((sum, bytes) => sum + bytes));
  console.log(`the host sent ${(share * 9).toFixed(1)} of the 9 copies`);
  expect(share * 9).toBeLessThan(4.5);
  await host.screenshot({ path: "test-results/sharing.png", fullPage: true });

  const shared = await timeSkip(everyone, 250);
  console.log(`after a skip everyone played on after ${shared.toFixed(1)} s with sharing`);
  // Someone others depend on goes, and nobody has to wait
  await everyoneReady(host, NINE);
  await host.waitForTimeout(15_000);
  const helper = [...(await origins(host)).values()].find((from) => guests.has(from))!;
  await guests.get(helper)!.context().close();
  const rest = everyone.filter((page) => page !== guests.get(helper));
  const at = await currentTime(host);
  await host.waitForTimeout(12_000);
  expect((await currentTime(host)) - at).toBeGreaterThan(11);
  await Promise.all(rest.map((page) => expectPlaying(page)));
  expect([...(await origins(host)).values()]).not.toContain(helper);

  // Everyone may insist on the host
  for (const guest of rest.slice(1)) {
    await guest.getByLabel("Get the film straight from the host").check();
  }
  await expect.poll(() => fromHost(host), { timeout: 30_000 }).toBe(8);
  const direct = await timeSkip(rest, 450);
  console.log(
    `after a skip everyone played on after ${shared.toFixed(1)} s with sharing, ${direct.toFixed(1)} s without`,
  );
});

test("a guest who spoils the film is found out, and nobody sees it", async ({ browser }) => {
  test.setTimeout(150_000);
  const names = ["Ana", "Bo", "Cy", "Di"];
  const { host, guests, everyone } = await openLimitedRoom(browser, names, 50, 50);
  for (const guest of guests.values()) {
    await guest.evaluate(() => void ((window as unknown as Counted).spoil = true));
  }
  await press(host, "Play");
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  await seekTo(host, 60);
  await expect.poll(() => fromHost(host), { timeout: 40_000 }).toBe(4);
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  for (const page of guests.values()) {
    expect(await page.locator("video").evaluate((video: HTMLVideoElement) => video.error)).toBeNull();
  }
});

test("someone who is removed gets no more film from the others either", async ({ browser }) => {
  test.setTimeout(150_000);
  const { host, guests } = await openLimitedRoom(browser, ["Ana", "Bo", "Cy", "Di"], 50, 50);
  await press(host, "Play");
  await expect.poll(async () => (await fromHost(host)) <= 2, { timeout: 40_000 }).toBe(true);
  const [name, helper] = [...(await origins(host))].find(([, from]) => guests.has(from))!;
  const removed = guests.get(name)!;
  await removed.evaluate(() => {
    // Someone who changed their page to hold on to every connection
    RTCPeerConnection.prototype.close = () => undefined;
  });
  await press(host, `Remove ${name}`);
  await expect(removed.getByRole("status")).toHaveText("The host removed you from the room.");
  await expect(person(guests.get(helper)!, name)).toHaveCount(0);
  await expectPlaying(guests.get(helper)!);
});
