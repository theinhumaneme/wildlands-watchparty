import { expect, test } from "@playwright/test";
import { expectInSync, expectPlaying, measureSync, openRoom, seekTo } from "./room";

const films = [
  { file: "h264-aac.mp4", converted: null },
  { file: "h264-aac.mkv", converted: null },
  { file: "h264-ac3.mkv", converted: "AC3" },
  { file: "h264-dts.mkv", converted: "DTS" },
  { file: "h264-truehd.mkv", converted: "TRUEHD" },
  { file: "hevc10-aac.mkv", converted: null },
  { file: "h264-two-audio-subs.mkv", converted: null },
];

for (const { file, converted } of films) {
  test(`${file} plays with sound on both sides`, async ({ browser }) => {
    const { host, guest } = await openRoom(browser, file);
    await host.getByRole("button", { name: "Play" }).click();
    for (const page of [host, guest]) {
      await expectPlaying(page);
      const flashes = await measureSync(page, 4);
      console.log(file, page === host ? "host" : "guest", flashes.map(({ beepOffset }) => beepOffset?.toFixed(0)).join(" "), "ms");
      expectInSync(flashes);
      const note = page.getByText("Audio converted from");
      await (converted ? expect(note).toContainText(converted) : expect(note).toHaveCount(0));
    }
  });
}

test("play, pause and seek from either side apply to both", async ({ browser }) => {
  const { host, guest } = await openRoom(browser, "h264-aac.mkv");
  const paused = (page: typeof host) => page.locator("video").evaluate((video: HTMLVideoElement) => video.paused);
  const time = (page: typeof host) => page.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime);

  await guest.getByRole("button", { name: "Play" }).click();
  await Promise.all([expectPlaying(host), expectPlaying(guest)]);

  await host.getByRole("button", { name: "Pause" }).click();
  await expect.poll(() => paused(guest)).toBe(true);
  await expect.poll(() => paused(host)).toBe(true);

  await seekTo(guest, 70);
  await expect.poll(() => time(host)).toBeCloseTo(70, 1);
  await expect.poll(() => time(guest)).toBeCloseTo(70, 1);

  await host.getByRole("button", { name: "Play" }).click();
  await Promise.all([expectPlaying(host), expectPlaying(guest)]);
});

for (const file of ["h264-aac.mkv", "h264-ac3.mkv", "h264-gop10.mkv", "h264-opengop.mkv", "hevc10-aac.mkv"]) {
  test(`ten random seeks in ${file} resume in sync`, async ({ browser }) => {
    const { host, guest } = await openRoom(browser, file);
    await host.getByRole("button", { name: "Play" }).click();
    await expectPlaying(guest);
    const results: string[] = [];
    for (let i = 0; i < 10; i++) {
      const target = Math.round(Math.random() * 1100) / 10;
      const asked = Date.now();
      await seekTo(i % 2 ? host : guest, target);
      await expect.poll(() => guest.locator("video").evaluate((v: HTMLVideoElement, t) => v.currentTime > t + 0.05 && v.currentTime < t + 5, target)).toBe(true);
      const resumed = Date.now() - asked;
      const flashes = await measureSync(guest, 2.2);
      results.push(`${target}s: ${resumed} ms, sync ${flashes.map(({ beepOffset }) => beepOffset?.toFixed(0)).join("/")}`);
      expectInSync(flashes);
    }
    console.log(`${file}\n  ${results.join("\n  ")}`);
  });
}
