import { expect, test, type Page } from "@playwright/test";
import { expectInSync, expectPlaying, films, measureSync, openFilm, openPage, seekTo } from "./room";

for (const { file } of [...films, { file: "h264-opengop.mkv" }]) {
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

/** WebKit gives Web Audio only silence for this kind of video, so sound can't be checked beyond there being a track. */
async function expectPictureAndAudioTrack(page: Page): Promise<void> {
  const tracks = await page
    .locator("video")
    .evaluate((video) => (video as HTMLVideoElement & { audioTracks: ArrayLike<unknown> }).audioTracks.length);
  expect(tracks).toBe(1);
  const flashes = await measureSync(page, 3);
  expect(flashes.length).toBeGreaterThan(0);
  for (const { label, mediaTime } of flashes) {
    expect(Math.abs(mediaTime - label)).toBeLessThan(1.5 / 24);
  }
}
