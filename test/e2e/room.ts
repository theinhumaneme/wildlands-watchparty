import { fileURLToPath } from "node:url";
import { expect, type Browser, type Page } from "@playwright/test";

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/media/${name}`, import.meta.url));

/** Hosts a film in one browser profile and joins from another. */
export async function openRoom(browser: Browser, file: string, prepare?: (page: Page) => Promise<unknown>) {
  const host = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext()).newPage();
  for (const [name, page] of Object.entries({ host, guest })) {
    page.on("pageerror", (error) => console.log(`${name} page error:`, error.message));
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") {
        console.log(`${name} console:`, message.text());
      }
    });
    await prepare?.(page);
  }
  await host.goto("/");
  await host.locator("input[type=file]").setInputFiles(fixture(file));
  const link = await host.getByRole("link").getAttribute("href", { timeout: 20_000 });
  await guest.goto(link!);
  await guest.getByRole("button", { name: "Join" }).click();
  await expect(guest.getByRole("button", { name: "Play" })).toBeVisible({ timeout: 20_000 });
  return { host, guest };
}

/** Waits until the video is advancing on this page. */
export async function expectPlaying(page: Page, timeout = 15_000): Promise<void> {
  const start = await currentTime(page);
  await expect.poll(async () => (await currentTime(page)) - start, { timeout }).toBeGreaterThan(0.5);
}

export const currentTime = (page: Page) => page.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime);

export async function seekTo(page: Page, seconds: number): Promise<void> {
  const slider = page.getByRole("slider", { name: "Position" });
  await slider.fill(String(seconds));
  await slider.blur();
}

/**
 * Watches the fixtures' once-a-second flash and beep. Returns, per second seen, how far the beep was from the flash
 * and whether the second number drawn in the picture matches the video's clock.
 */
export function measureSync(page: Page, seconds: number) {
  return page.locator("video").evaluate(async (video: HTMLVideoElement, seconds) => {
    const store = window as unknown as { analyser?: AnalyserNode };
    if (!store.analyser) {
      const audio = new AudioContext();
      await audio.resume();
      store.analyser = new AnalyserNode(audio, { fftSize: 256 });
      audio.createMediaElementSource(video).connect(store.analyser).connect(audio.destination);
    }
    const { analyser } = store;
    const canvas = new OffscreenCanvas(640, 360);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const bright = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[0]! > 128;
    const flashes: { at: number; label: number; mediaTime: number }[] = [];
    const beeps: number[] = [];
    const end = performance.now() + seconds * 1000;

    let wasBright = true;
    const onFrame: VideoFrameRequestCallback = (_now, { mediaTime, expectedDisplayTime }) => {
      context.drawImage(video, 0, 0, 640, 360);
      const isBright = bright(320, 200);
      if (isBright && !wasBright) {
        const label = Array.from({ length: 10 }, (_, bit) => (bright(bit * 64 + 32, 32) ? 1 << bit : 0)).reduce((a, b) => a + b);
        flashes.push({ at: expectedDisplayTime, label, mediaTime });
      }
      wasBright = isBright;
      if (performance.now() < end) {
        video.requestVideoFrameCallback(onFrame);
      }
    };
    video.requestVideoFrameCallback(onFrame);

    const samples = new Float32Array(analyser.fftSize);
    let quietSince = performance.now();
    while (performance.now() < end) {
      analyser.getFloatTimeDomainData(samples);
      const now = performance.now();
      if (samples.some((sample) => Math.abs(sample) > 0.05)) {
        if (now - quietSince > 500) {
          beeps.push(now);
        }
        quietSince = now;
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return flashes.map(({ at, label, mediaTime }) => ({
      label,
      mediaTime,
      beepOffset: beeps.map((beep) => beep - at).sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? null,
    }));
  }, seconds);
}

/** Checks what `measureSync` saw: the right picture for the time, and sound within 100 ms of it. */
export function expectInSync(flashes: Awaited<ReturnType<typeof measureSync>>): void {
  const heard = flashes.filter(({ beepOffset }) => beepOffset !== null && Math.abs(beepOffset) < 500);
  expect(heard.length, `flashes with a beep: ${JSON.stringify(flashes)}`).toBeGreaterThan(0);
  for (const { label, mediaTime, beepOffset } of heard) {
    expect(Math.abs(mediaTime - label)).toBeLessThan(1 / 24);
    expect(Math.abs(beepOffset!)).toBeLessThan(100);
  }
}
