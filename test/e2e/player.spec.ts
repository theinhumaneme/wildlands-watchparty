import { expect, test, type Page } from "@playwright/test";
import {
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
    test.skip(browserName === "firefox" && file.startsWith("hevc"), "Firefox can't seek in it, see the test below");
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

test("a film the browser can't start from says so", async ({ browser, browserName }) => {
  test.skip(browserName !== "firefox", "Only Firefox refuses HEVC key frames that aren't IDR");
  const page = await openPage(browser, "host");
  await openFilm(page, "hevc10-aac.mkv");
  await page.getByRole("button", { name: "Play" }).click();
  await expectPlaying(page);
  await seekTo(page, 80);
  await expect(page.getByRole("status")).toContainText("can't start this film from here", { timeout: 10_000 });
});

/** WebKit gives Web Audio only silence for this kind of video, so sound can't be checked beyond there being a track. */
async function expectPictureAndAudioTrack(page: Page): Promise<void> {
  const tracks = await page
    .locator("video")
    .evaluate((video) => (video as HTMLVideoElement & { audioTracks: ArrayLike<unknown> }).audioTracks.length);
  expect(tracks).toBe(1);
  expectRightPicture(await measureSync(page, 3));
}
