import { expect, test } from "@playwright/test";
import { expectInSync, expectPlaying, measureSync, openRoom } from "./room";

test("both sides start every time", async ({ browser }) => {
  for (let i = 0; i < 12; i++) {
    const { host, guest } = await openRoom(browser, i % 2 ? "h264-opengop.mkv" : "h264-aac.mkv");
    await host.getByRole("button", { name: "Play" }).click();
    await Promise.all([expectPlaying(guest, 6000), expectPlaying(host, 6000)]);
    await host.context().close();
    await guest.context().close();
  }
});

for (const file of ["h264-aac.mkv", "h264-opengop.mkv"]) {
  test(`${file} plays on after old film is removed`, async ({ browser }) => {
    const { host, guest } = await openRoom(browser, file);
    await host.getByRole("button", { name: "Play" }).click();
    await expectPlaying(guest);
    const restarts = await guest.locator("video").evaluateHandle((video: HTMLVideoElement) => {
      const counter = { count: 0 };
      video.addEventListener("waiting", () => counter.count++);
      return counter;
    });
    await guest.waitForTimeout(45_000);
    const [start, end] = await guest
      .locator("video")
      .evaluate((video: HTMLVideoElement) => [video.buffered.start(0), video.buffered.end(0)]);
    console.log(`${file}: holds ${start!.toFixed(1)} s to ${end!.toFixed(1)} s`);
    expect(await restarts.evaluate(({ count }) => count)).toBe(0);
    expectInSync(await measureSync(guest, 3));
  });
}
