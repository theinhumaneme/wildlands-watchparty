import { expect, test, type Page } from "@playwright/test";
import {
  currentTime,
  expectInSync,
  expectPlaying,
  expectRightPicture,
  films,
  measureSync,
  openFilm,
  openPage,
  seekTo,
} from "./room";

for (const { file } of [...films, { file: "h264-opengop.mkv" }, { file: "h264-gop45.mkv" }]) {
  test(`${file} plays and seeks for the host alone`, async ({ browser, browserName }) => {
    const page = await openPage(browser, "host");
    await openFilm(page, file);
    await page.getByRole("button", { name: "Play" }).click();
    await expectPlaying(page);
    const offsets: string[] = [];
    for (const target of [null, 80.3, 13.7]) {
      if (target !== null) {
        await seekTo(page, target);
        await page.waitForTimeout(1000);
        await expectPlaying(page);
      }
      if (browserName === "webkit") {
        await expectPictureAndAudioTrack(page);
        continue;
      }
      const flashes = await measureSync(page, 3);
      offsets.push(flashes.map(({ beepOffset }) => beepOffset?.toFixed(0)).join("/"));
      expectInSync(flashes);
    }
    console.log(file, offsets.join("  "));
  });
}

test("a hiccup in the middle doesn't end the film", async ({ browser }) => {
  const page = await openPage(browser, "host", (page) =>
    page.addInitScript(() => {
      const { appendBuffer } = SourceBuffer.prototype;
      SourceBuffer.prototype.appendBuffer = function (data) {
        const broken = window as { isBroken?: boolean };
        if (broken.isBroken) {
          broken.isBroken = false;
          throw new DOMException("The decoder was reset", "InvalidStateError");
        }
        appendBuffer.call(this, data);
      };
    }),
  );
  await openFilm(page, "h264-aac.mkv");
  await page.getByRole("button", { name: "Play" }).click();
  await expectPlaying(page);
  await page.evaluate(() => ((window as { isBroken?: boolean }).isBroken = true));
  await seekTo(page, 60);
  await expect.poll(() => page.evaluate(() => (window as { isBroken?: boolean }).isBroken)).toBe(false);
  await page.waitForTimeout(1500);
  await expectPlaying(page);
  expect(await currentTime(page)).toBeGreaterThan(59);
  await expect(page.getByRole("status")).toHaveText("");
});

test("an HEVC film goes on in Firefox once what's been watched is removed", async ({ browser, browserName }) => {
  test.skip(browserName !== "firefox", "Firefox removes everything if it doesn't know the key frames");
  const page = await openPage(browser, "host");
  await openFilm(page, "hevc10-aac.mkv");
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => currentTime(page), { timeout: 60_000 }).toBeGreaterThan(40);
  await expectPlaying(page);
  await expect(page.getByRole("status")).toHaveText("");
});

/** WebKit gives Web Audio only silence for this kind of video, so sound can't be checked beyond there being a track. */
async function expectPictureAndAudioTrack(page: Page): Promise<void> {
  const tracks = await page
    .locator("video")
    .evaluate((video) => (video as HTMLVideoElement & { audioTracks: ArrayLike<unknown> }).audioTracks.length);
  expect(tracks).toBe(1);
  expectRightPicture(await measureSync(page, 3));
}

test("a browser that starts nothing by itself still plays once asked to", async ({ browser }) => {
  // Like Safari with auto-play turned off, or on an iPhone that saves power, where even silent video needs a click
  const page = await openPage(browser, "host", (page) =>
    page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      let clickedAt = -Infinity;
      addEventListener("click", () => (clickedAt = performance.now()), true);
      HTMLMediaElement.prototype.play = function () {
        return performance.now() - clickedAt < 1000
          ? play.call(this)
          : Promise.reject(new DOMException("Not without a click", "NotAllowedError"));
      };
    }),
  );
  await openFilm(page, "h264-aac.mkv");
  await expect(page.locator("#root video")).toHaveJSProperty("readyState", 4);
  await expect(page.getByText(/can't play this film/)).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expectPlaying(page);
});
