import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  askToJoin,
  currentTime,
  expectInRoom,
  expectPlaying,
  fixture,
  letIn,
  openFilm,
  openPage,
  requestFrom,
  seekTo,
} from "./room";

const FILM = "h264-aac.mkv";
/** Set to 600 for the ten-minute check. */
const TOGETHER_SECONDS = Number(process.env.TOGETHER_SECONDS ?? 40);

type Controlled = { film: { isStuck: boolean; held: (() => void)[] }; hidden: boolean };

/** Lets a test stop the film from arriving, and hide the page. */
const control = (page: Page) =>
  page.addInitScript(() => {
    const store = window as unknown as Controlled;
    store.film = { isStuck: false, held: [] };
    store.hidden = false;
    const { send } = RTCDataChannel.prototype;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      const go = () => this.readyState === "open" && send.call(this, data);
      if (this.label === "film" && store.film.isStuck) {
        store.film.held.push(go);
      } else {
        go();
      }
    };
    Object.defineProperty(document, "hidden", { get: () => store.hidden });
  });

const stopFilm = (page: Page) => page.evaluate(() => void ((window as unknown as Controlled).film.isStuck = true));
const resumeFilm = (page: Page) =>
  page.evaluate(() => {
    const { film } = window as unknown as Controlled;
    film.isStuck = false;
    film.held.splice(0).forEach((go) => go());
  });

async function openRoomWith(browser: Browser, names: string[], file = FILM) {
  const host = await openPage(browser, "host", control);
  host.on("dialog", (dialog) => void dialog.accept()); // Leave the page when asked
  const link = await openFilm(host, file);
  const guests: Page[] = [];
  for (const name of names) {
    const guest = await openPage(browser, name, control);
    await askToJoin(guest, link, name);
    await letIn(host, name);
    await expectInRoom(guest);
    guests.push(guest);
  }
  for (const name of names) {
    await expect(person(host, name)).not.toContainText("loading");
  }
  return { host, guests, link };
}

const person = (page: Page, name: string) =>
  page.getByRole("region", { name: "In the room" }).getByRole("listitem").filter({ has: page.locator("bdi").getByText(name, { exact: true }) });
const isPaused = (page: Page) => page.locator("video").evaluate((video: HTMLVideoElement) => video.paused);
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

/** The largest distance between any two people, in seconds. */
async function spread(pages: Page[]): Promise<number> {
  const offsets = await Promise.all(
    pages.map((page) => page.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime - Date.now() / 1000)),
  );
  return Math.max(...offsets) - Math.min(...offsets);
}

const expectTogether = (pages: Page[]) => expect.poll(() => spread(pages), { timeout: 20_000 }).toBeLessThan(0.2);

test(`five people stay within 200 ms for ${TOGETHER_SECONDS} seconds`, async ({ browser }) => {
  test.setTimeout((TOGETHER_SECONDS + 90) * 1000);
  const { host, guests } = await openRoomWith(browser, ["Ana", "Bo", "Cy", "Di"], "long.mkv");
  const everyone = [host, ...guests];
  await press(host, "Play");
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  await expectTogether(everyone);

  // Make sure that this notices someone being out of place, and that they get back in line
  await guests[0]!.locator("video").evaluate((video: HTMLVideoElement) => void (video.currentTime -= 0.5));
  const moved = await spread(everyone);
  expect(moved).toBeGreaterThan(0.3);
  await expectTogether(everyone);
  console.log(`moved one person ${(moved * 1000).toFixed(0)} ms away, and they came back`);

  const spreads: number[] = [];
  const end = Date.now() + TOGETHER_SECONDS * 1000;
  while (Date.now() < end) {
    spreads.push(await spread(everyone));
    for (const page of everyone) {
      expect(await isPaused(page)).toBe(false);
    }
    await host.waitForTimeout(1000);
  }
  const worst = Math.max(...spreads);
  console.log(`${spreads.length} checks: at most ${(worst * 1000).toFixed(0)} ms apart, at the end ${(spreads.at(-1)! * 1000).toFixed(0)} ms`);
  expect(await currentTime(host)).toBeGreaterThan(TOGETHER_SECONDS);
  expect(worst).toBeLessThan(0.2);
});

/** Everyone is playing when someone skips to film that doesn't arrive for Sam. */
async function openRoomWithSamStuck(browser: Browser) {
  // Too big to be read ahead whole, and stopped before much has been, which would keep Sam going
  const { host, guests } = await openRoomWith(browser, ["Ana", "Sam"], "h264-dts.mkv");
  const [ana, sam] = guests as [Page, Page];
  const everyone = [host, ana, sam];
  await stopFilm(sam);
  await press(host, "Play");
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  await seekTo(ana, 100);
  for (const page of everyone) {
    await expect(page.getByText("Waiting for Sam")).toBeVisible();
    await expect.poll(() => isPaused(page)).toBe(true);
  }
  await expect(person(ana, "Sam")).toContainText("loading");
  return { host, ana, sam, everyone };
}

test("the film waits for someone who is loading", async ({ browser }) => {
  const { host, sam, everyone } = await openRoomWithSamStuck(browser);
  const held = await currentTime(host);
  expect(held).toBeGreaterThan(100);
  expect(held).toBeLessThan(101.5);
  await host.waitForTimeout(1500);
  expect(await currentTime(host)).toBe(held);

  await resumeFilm(sam);
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  await expect(host.getByText("Waiting for Sam")).toHaveCount(0);
  await expectTogether(everyone);
});

test("anyone can choose to go on without someone who is loading", async ({ browser }) => {
  const { host, ana, sam, everyone } = await openRoomWithSamStuck(browser);
  await press(ana, "Keep playing");
  await Promise.all([expectPlaying(host), expectPlaying(ana)]);
  await expect(host.getByText("Ana chose to keep playing")).toBeVisible();
  await expect(sam.getByText("Waiting for Sam")).toHaveCount(0);
  await expect(person(host, "Sam")).toContainText("loading");
  await resumeFilm(sam);
  await expect(person(host, "Sam")).not.toContainText("loading");
  await expectTogether(everyone);
});

test("someone who joins late doesn't hold up the film, and starts where everyone is", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana"]);
  await seekTo(host, 50);
  await press(host, "Play");
  await expectPlaying(host);

  const late = await openPage(browser, "late", async (page) => {
    await control(page);
    await page.addInitScript(() => void ((window as unknown as Controlled).film.isStuck = true));
  });
  await askToJoin(late, link, "Lee");
  await letIn(host, "Lee");
  await expect(person(host, "Lee")).toContainText("loading");
  await host.waitForTimeout(2000);
  await expect(host.getByText("Waiting for Lee")).toHaveCount(0);
  await expectPlaying(host);

  await resumeFilm(late);
  await expectInRoom(late);
  await expectPlaying(late);
  expect(await late.locator("video").evaluate((video: HTMLVideoElement) => video.buffered.start(0))).toBeGreaterThan(40);
  await expectTogether([host, ...guests, late]);
});

test("nobody waits for a guest whose page is hidden and stopped, but a hidden page can play on", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await press(host, "Play");
  await expectPlaying(ana);

  await ana.evaluate(() => void ((window as unknown as Controlled).hidden = true));
  await ana.waitForTimeout(2000);
  await expectPlaying(ana);
  await expect(person(host, "Ana")).not.toContainText("away");

  // What phones do to a video in the background
  await ana.locator("video").evaluate((video: HTMLVideoElement) => {
    video.pause();
    video.play = () => Promise.reject(new DOMException("Hidden", "NotAllowedError"));
  });
  await expect(person(host, "Ana")).toContainText("away");
  await expectPlaying(host);
  await seekTo(host, 90); // Not loaded for Ana
  await expectPlaying(host);
  await host.waitForTimeout(1500);
  await expect(host.getByText("Waiting for Ana")).toHaveCount(0);

  await ana.locator("video").evaluate((video: HTMLVideoElement) => {
    delete (video as Partial<HTMLVideoElement>).play;
    (window as unknown as Controlled).hidden = false;
  });
  await expectPlaying(ana);
  await expect(person(host, "Ana")).not.toContainText(/away|loading/);
  await expectTogether([host, ana]);
});

test("the host can refresh and carry on from the same place, paused", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana", "Bo"]);
  const [ana, bo] = guests as [Page, Page];
  await seekTo(host, 40);
  await press(host, "Play");
  await expectPlaying(ana);
  await host.waitForTimeout(6000);
  const source = await ana.locator("video").getAttribute("src");
  const before = await currentTime(host);

  await host.reload();
  for (const guest of [ana, bo]) {
    await expect(guest.getByRole("status")).toHaveText("Waiting for the host to come back");
    await expect.poll(() => isPaused(guest)).toBe(true);
    await expect(guest.getByRole("button", { name: "Pause" })).toBeDisabled();
  }
  expect(Math.abs((await currentTime(ana)) - before)).toBeLessThan(2); // Holds its place

  await expect(host.getByRole("region", { name: "Carry on with your last room" })).toContainText(FILM);
  await host.getByLabel("Pick the film again").setInputFiles(fixture(FILM));
  expect(await host.getByLabel("Link for your friends").inputValue()).toBe(link);
  for (const name of ["Ana", "Bo"]) {
    await expect(person(host, name)).toBeVisible({ timeout: 20_000 }); // Without asking again
    await expect(person(host, name)).not.toContainText("loading");
  }
  for (const page of [host, ana, bo]) {
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
    expect(await isPaused(page)).toBe(true);
  }
  const after = await currentTime(host);
  console.log(`host was at ${before.toFixed(1)} s, and came back at ${after.toFixed(1)} s`);
  expect(before - after).toBeGreaterThan(-0.5);
  expect(before - after).toBeLessThan(6);
  await expect.poll(() => currentTime(ana)).toBeCloseTo(after, 1);
  expect(await ana.locator("video").getAttribute("src")).toBe(source); // Kept what it had loaded

  await press(bo, "Play");
  await Promise.all([host, ana, bo].map((page) => expectPlaying(page)));
  await expectTogether([host, ana, bo]);
});

test("coming back with a different film starts it from the beginning", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await seekTo(host, 40);
  await expect.poll(() => currentTime(ana)).toBeCloseTo(40, 1);
  await host.reload();
  await host.getByLabel("Pick the film again").setInputFiles(fixture("h264-gop10.mkv"));
  await expect(ana.getByText("h264-gop10.mkv")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => Promise.all([currentTime(host), currentTime(ana)])).toEqual([0, 0]);
  await press(ana, "Play");
  await Promise.all([expectPlaying(host), expectPlaying(ana)]);
});

test("the host can change films, and one that can't be played leaves the current one alone", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await press(host, "Play");
  await expectPlaying(ana);
  await host.getByLabel("Change film").setInputFiles({ name: "notes.mkv", mimeType: "video/x-matroska", buffer: Buffer.from("not a film") });
  await expect(host.getByRole("status")).toHaveClass("error");
  await Promise.all([expectPlaying(host), expectPlaying(ana)]);

  await host.getByLabel("Change film").setInputFiles(fixture("h264-ac3.mkv"));
  for (const page of [host, ana]) {
    await expect(page.getByText("h264-ac3.mkv")).toBeVisible();
    await expect(page.getByText("Audio converted from AC3")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    await expect.poll(() => currentTime(page)).toBe(0);
  }
  await expect(person(host, "Ana")).not.toContainText("loading");
  await press(host, "Play");
  await Promise.all([expectPlaying(host), expectPlaying(ana)]);
  await expectTogether([host, ana]);
});

test("people acting at once end in the same state", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana", "Bo"]);
  const everyone = [host, ...guests];
  const label = (page: Page) => page.getByRole("button", { name: /^(Play|Pause)$/ }).innerText();
  for (let round = 0; round < 6; round++) {
    await Promise.all([
      seekTo(everyone[round % 3]!, 20 + round * 10),
      seekTo(everyone[(round + 1) % 3]!, 25 + round * 10),
      everyone[(round + 2) % 3]!.getByRole("button", { name: /^(Play|Pause)$/ }).click(),
    ]);
    await expect.poll(async () => new Set(await Promise.all(everyone.map(label))).size).toBe(1);
    await expect.poll(async () => new Set(await Promise.all(everyone.map((page) => page.locator(".notice").innerText()))).size).toBe(1);
    const isPlaying = (await label(host)) === "Pause";
    if (isPlaying) {
      await expectTogether(everyone);
    } else {
      const apart = async () => {
        const times = await Promise.all(everyone.map(currentTime));
        return Math.max(...times) - Math.min(...times);
      };
      await expect.poll(apart).toBeLessThan(0.02); // Less than a frame
    }
  }
});

test("quick skips become one, and everyone sees who did it", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  const seeks = await host.locator("video").evaluateHandle((video: HTMLVideoElement) => {
    const counter = { count: 0 };
    video.addEventListener("seeking", () => counter.count++);
    return counter;
  });
  for (let i = 0; i < 3; i++) {
    await press(ana, "Skip 10 s");
  }
  await expect(host.getByText("Ana went to 00:00:30")).toBeVisible();
  await expect.poll(() => currentTime(ana)).toBeCloseTo(30, 1);
  expect(await seeks.evaluate(({ count }) => count)).toBe(1);
});

test("ending the room tells everyone, and it can't be carried on", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana"]);
  const waiting = await openPage(browser, "waiting");
  await askToJoin(waiting, link, "Bo");
  await expect(requestFrom(host, "Bo")).toBeVisible();
  await press(host, "End room");
  await press(host, "End it");
  await expect(host.getByRole("status")).toHaveText("You ended the room.");
  for (const page of [...guests, waiting]) {
    await expect(page.getByRole("status")).toHaveText("The host ended the room.");
    await expect(page.locator("video")).toBeHidden();
  }
  await host.getByRole("link", { name: "Start another room" }).click();
  await expect(host.getByLabel("MP4 or MKV file")).toBeVisible();
  await expect(host.getByText("Carry on with your last room")).toHaveCount(0);
});
