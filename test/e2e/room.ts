import { fileURLToPath } from "node:url";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/media/${name}`, import.meta.url));

/** `converted` is the audio format that has to be converted, if any. */
export const films = [
  { file: "h264-aac.mp4", converted: null },
  { file: "h264-aac.mkv", converted: null },
  { file: "h264-ac3.mkv", converted: "AC3" },
  { file: "h264-dts.mkv", converted: "DTS" },
  { file: "h264-truehd.mkv", converted: "TRUEHD" },
  { file: "hevc10-aac.mkv", converted: null },
  { file: "h264-two-audio-subs.mkv", converted: null },
];

/** Hosts a film in one browser profile and joins from another. */
export async function openRoom(browser: Browser, file: string, prepare?: (page: Page) => Promise<unknown>) {
  const host = await openPage(browser, "host", prepare);
  const guest = await openPage(browser, "guest", prepare);
  const link = await openFilm(host, file);
  await askToJoin(guest, link, "Ana");
  await letIn(host, "Ana");
  await expectInRoom(guest);
  return { host, guest };
}

export async function askToJoin(page: Page, link: string, name: string): Promise<void> {
  await page.goto(link);
  await page.getByRole("textbox", { name: "Your name" }).fill(name);
  await page.getByRole("button", { name: "Join" }).click();
}

export const requestFrom = (host: Page, name: string) =>
  host.getByRole("list", { name: "Requests to join" }).getByRole("listitem").filter({ hasText: name });

export const letIn = (host: Page, name: string) =>
  requestFrom(host, name).getByRole("button", { name: "Let in" }).click();

export async function remove(host: Page, name: string): Promise<void> {
  await host.getByRole("button", { name: `Remove ${name}` }).click();
  await host.getByRole("button", { name: "Remove", exact: true }).click();
}

export const expectInRoom = (guest: Page) =>
  expect(guest.getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible({
    timeout: 20_000,
  });

/** Opens a page in its own browser profile, and prints any problems it reports. */
export async function openPage(
  browser: Browser,
  name: string,
  prepare?: (page: Page) => Promise<unknown>,
): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => console.log(`${name} page error:`, error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      console.log(`${name} console:`, message.text());
    }
  });
  await prepare?.(page);
  return page;
}

/** Hosts a film and returns the link to its room. */
export async function openFilm(page: Page, file: string, name = "Hana"): Promise<string> {
  const link = await openEmpty(page, name);
  await pickFilm(page, fixture(file));
  return link;
}

export const pickFilm = (page: Page, file: Parameters<Locator["setInputFiles"]>[0]) =>
  page.getByLabel("MP4 or MKV file").setInputFiles(file);

/** Opens a room without a film, and returns its link. */
export async function openEmpty(page: Page, name = "Hana"): Promise<string> {
  await page.goto("/");
  const create = page.getByRole("button", { name: "Create room" });
  await expect(create).toBeDisabled(); // Everyone needs a name, the host too
  await page.getByRole("textbox", { name: "Your name" }).fill(name);
  await create.click();
  return copiedLink(page);
}

/** Goes back into the last room after a refresh, and picks a film again. */
export async function comeBack(page: Page, file: string): Promise<void> {
  await page.getByRole("button", { name: "Go back in" }).click();
  await pickFilm(page, fixture(file));
}

/** What the button for inviting friends copies. */
export async function copiedLink(page: Page): Promise<string> {
  const button = page.getByRole("button", { name: "Copy invite link" });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void ((window as unknown as { copied: string }).copied = text);
  });
  await button.click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  return page.evaluate(() => (window as unknown as { copied: string }).copied);
}

/** Waits until the video is advancing on this page. */
export async function expectPlaying(page: Page, timeout = 15_000): Promise<void> {
  const start = await currentTime(page);
  await expect.poll(async () => (await currentTime(page)) - start, { timeout }).toBeGreaterThan(0.5);
}

export const currentTime = (page: Page) =>
  page.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime);

export async function seekTo(page: Page, seconds: number): Promise<void> {
  const slider = page.getByRole("slider", { name: "Position" });
  await slider.fill(String(seconds));
  await slider.blur();
}

type Flash = Awaited<ReturnType<typeof measureSync>>[number];
/** One frame of the fixtures, in seconds. */
const FRAME = 1 / 24;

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
        const label = Array.from({ length: 10 }, (_, bit) => (bright(bit * 64 + 32, 32) ? 1 << bit : 0)).reduce(
          (a, b) => a + b,
        );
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
export function expectInSync(flashes: Flash[]): void {
  expectRightPicture(flashes);
  const heard = flashes.filter(({ beepOffset }) => beepOffset !== null && Math.abs(beepOffset) < 500);
  expect(heard.length, `flashes with a beep: ${JSON.stringify(flashes)}`).toBeGreaterThan(0);
  for (const { beepOffset } of heard) {
    expect(Math.abs(beepOffset!)).toBeLessThan(100);
  }
}

/**
 * Checks that each flash was at the second drawn in it. A busy browser can miss a flash's first frame or two, which
 * looks like being late, so every flash must be close and the best within a frame.
 */
export function expectRightPicture(flashes: Flash[]): void {
  const late = flashes.map(({ mediaTime, label }) => mediaTime - label);
  expect(Math.min(...late)).toBeGreaterThan(-FRAME / 2);
  expect(Math.min(...late)).toBeLessThan(FRAME * 1.5);
  expect(Math.max(...late)).toBeLessThan(0.1);
}
