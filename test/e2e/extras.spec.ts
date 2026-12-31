import { expect, test, type Page } from "@playwright/test";
import { openRoomWith, person, press } from "./people";
import {
  fixture,
  askToJoin,
  currentTime,
  expectInRoom,
  expectPlaying,
  letIn,
  openPage,
  seekTo,
  measureSync,
} from "./room";

const TWO = "h264-two-audio-subs.mkv";
const audio = (page: Page) => page.getByLabel("Audio", { exact: true });
const subtitles = (page: Page) => page.getByLabel("Subtitles", { exact: true });
const shown = (page: Page) => page.locator(".subtitles");

/** The pitch of the beep that's playing: the first audio track beeps at 1000 Hz and the second at 400 Hz. */
function pitch(page: Page): Promise<number> {
  return page.locator("video").evaluate(async (video: HTMLVideoElement) => {
    const store = window as unknown as { pitch?: AnalyserNode };
    if (!store.pitch) {
      const context = new AudioContext();
      await context.resume();
      store.pitch = new AnalyserNode(context, { fftSize: 2048 });
      context.createMediaElementSource(video).connect(store.pitch).connect(context.destination);
    }
    const bins = new Uint8Array(store.pitch.frequencyBinCount);
    const end = performance.now() + 2500;
    let best = { level: 0, bin: 0 };
    while (performance.now() < end) {
      store.pitch.getByteFrequencyData(bins);
      bins.forEach((level, bin) => {
        if (level > best.level) {
          best = { level, bin };
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return best.level > 100 ? (best.bin * store.pitch.context.sampleRate) / 2048 : 0;
  });
}
const HIGH = 1000;
const LOW = 400;
const expectPitch = async (page: Page, wanted: number) =>
  expect.poll(async () => Math.abs((await pitch(page)) - wanted), { timeout: 15_000 }).toBeLessThan(40);

test("audio follows the host until someone chooses for themselves", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana", "Bo"], TWO);
  const [ana, bo] = guests as [Page, Page];
  const everyone = [host, ana, bo];
  await press(host, "Play");
  await Promise.all(everyone.map((page) => expectPlaying(page)));
  await expect(audio(ana)).toContainText("Use host's choice: English (AAC stereo)");
  await Promise.all(everyone.map((page) => expectPitch(page, HIGH)));

  await audio(host).selectOption({ label: "Japanese (AAC stereo)" });
  await Promise.all(everyone.map((page) => expectPitch(page, LOW)));

  await audio(ana).selectOption({ label: "Japanese (AAC stereo)" }); // The same as the host's, but now Ana's own
  await audio(host).selectOption({ label: "English (AAC stereo)" });
  await Promise.all([expectPitch(host, HIGH), expectPitch(bo, HIGH), expectPitch(ana, LOW)]);

  await audio(ana).selectOption("host");
  await expectPitch(ana, HIGH);
});

test("changing the audio keeps the film where it was", async ({ browser }) => {
  const { host } = await openRoomWith(browser, ["Ana"], TWO);
  await seekTo(host, 60);
  await expect.poll(() => currentTime(host)).toBeCloseTo(60, 1);
  await audio(host).selectOption({ label: "Japanese (AAC stereo)" });
  await host.waitForTimeout(1000);
  expect(await currentTime(host)).toBeCloseTo(60, 1);
  await press(host, "Play");
  await expectPlaying(host);
  expect(await currentTime(host)).toBeLessThan(63);
});

test("subtitles follow the host, can be chosen separately, and turned off", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana", "Bo"], TWO);
  const [ana, bo] = guests as [Page, Page];
  await seekTo(host, 41); // "Line at 40 s" shows from 40 to 42
  await expect(subtitles(host)).toContainText("Japanese (ASS)");
  for (const page of [host, ana, bo]) {
    await expect(shown(page)).toBeEmpty();
  }
  await subtitles(host).selectOption({ label: "English (SRT)" });
  for (const page of [host, ana, bo]) {
    await expect(shown(page)).toHaveText("Line at 40 s");
  }
  await subtitles(ana).selectOption({ label: "Off" });
  await expect(shown(ana)).toBeEmpty();
  await expect(shown(bo)).toHaveText("Line at 40 s");
  await expect(audio(ana)).toHaveValue("host"); // One setting doesn't change the other

  await subtitles(bo).selectOption({ label: "Japanese (ASS)" });
  await subtitles(host).selectOption({ label: "Off" });
  await expect(shown(host)).toBeEmpty();
  await expect(shown(bo)).toHaveText("Line at 40 s");
  await subtitles(bo).selectOption("host");
  await expect(shown(bo)).toBeEmpty();

  await seekTo(host, 43); // Between lines
  await subtitles(host).selectOption({ label: "English (SRT)" });
  await expect(shown(host)).toBeEmpty();
});

const openSettings = (page: Page, title: string) => page.getByRole("button", { name: title }).click();
const setTo = async (page: Page, label: string, value: number) => {
  const field = page.getByRole("spinbutton", { name: label });
  await field.fill(String(value));
  await field.press("Enter");
};
const look = (page: Page) =>
  shown(page).evaluate((element: HTMLElement) => {
    const film = document.querySelector("video")!.getBoundingClientRect();
    const { bottom } = element.getBoundingClientRect();
    return {
      size: parseFloat(getComputedStyle(element).fontSize),
      up: Math.round(((film.bottom - bottom) / film.height) * 100),
    };
  });

test("subtitle delay, size and position follow the host until someone sets their own", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana", "Bo"], TWO);
  const [ana, bo] = guests as [Page, Page];
  const everyone = [host, ana, bo];
  await subtitles(host).selectOption({ label: "English (SRT)" });
  await seekTo(host, 42); // The moment "Line at 40 s" ends
  await expect.poll(() => currentTime(ana)).toBeCloseTo(42, 1);
  await expect(shown(ana)).toBeEmpty();
  for (const page of everyone) {
    await openSettings(page, "Subtitle settings");
  }
  await expect(ana.getByRole("group", { name: "Subtitle settings" })).toBeVisible();

  await press(host, "Subtitles later");
  for (const page of everyone) {
    await expect(shown(page)).toHaveText("Line at 40 s");
  }
  const usual = (await look(ana)).size;
  await setTo(host, "Size (%)", 150);
  await setTo(host, "Vertical position (%)", 60);
  for (const page of everyone) {
    await expect.poll(async () => (await look(page)).size / usual).toBeCloseTo(1.5, 1);
    await expect.poll(async () => (await look(page)).up).toBeGreaterThan(50);
  }

  await setTo(ana, "Size (%)", 80); // Only this one is Ana's own now
  await setTo(host, "Size (%)", 200);
  await setTo(host, "Vertical position (%)", 100);
  await expect.poll(async () => (await look(bo)).size / usual).toBeCloseTo(2, 1);
  await expect.poll(async () => (await look(ana)).up).toBeGreaterThan(85);
  expect((await look(ana)).size / usual).toBeCloseTo(0.8, 1);
  expect((await look(bo)).up).toBeLessThanOrEqual(100); // Not above the film

  await setTo(bo, "Delay (s)", -3);
  await expect(shown(bo)).toHaveText("Line at 45 s");
  await expect(shown(host)).toHaveText("Line at 40 s");
  await setTo(bo, "Delay (s)", 500);
  await expect(bo.getByRole("spinbutton", { name: "Delay (s)" })).toHaveValue("60");
  await press(bo, "Use host's settings");
  await expect(shown(bo)).toHaveText("Line at 40 s");

  const late = await openPage(browser, "late");
  await askToJoin(late, link, "Lee");
  await letIn(host, "Lee");
  await expectInRoom(late);
  await expect(shown(late)).toHaveText("Line at 40 s");
  await expect.poll(async () => (await look(late)).size / usual).toBeCloseTo(2, 1);
});

test("the host's tracks, settings and added subtitles are still there after a refresh", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana", "Bo"], TWO);
  const [ana, bo] = guests as [Page, Page];
  await audio(host).selectOption({ label: "Japanese (AAC stereo)" });
  await host.getByLabel("Add subtitles").setInputFiles({
    name: "own.srt",
    mimeType: "text/plain",
    buffer: Buffer.from("1\n00:00:00,000 --> 00:01:30,000\nFrom my own file\n"),
  });
  await openSettings(host, "Subtitle settings");
  await setTo(host, "Size (%)", 150);
  await setTo(host, "Delay (s)", 2);
  await host.keyboard.press("Escape");
  await openSettings(host, "Audio delay");
  await setTo(host, "Delay (s)", 0.3);
  await subtitles(bo).selectOption({ label: "English (SRT)" });
  await seekTo(host, 43); // Two seconds late, Bo sees "Line at 40 s"
  await expect(shown(bo)).toHaveText("Line at 40 s");

  await host.reload();
  await host.getByLabel("Pick the film again").setInputFiles(fixture(TWO));
  await expect(person(host, "Ana")).toBeVisible({ timeout: 20_000 });
  await expect(person(host, "Ana")).not.toContainText("loading");
  const late = await openPage(browser, "late");
  await askToJoin(late, link, "Lee");
  await letIn(host, "Lee");
  await expectInRoom(late);
  await expect(audio(host).locator("option:checked")).toHaveText("Japanese (AAC stereo)");
  await expect(subtitles(host).locator("option:checked")).toHaveText("own.srt");
  await expect(subtitles(host)).toContainText("English (SRT)"); // The film's own are listed again too
  for (const page of [host, ana, late]) {
    await expect(shown(page)).toHaveText("From my own file");
    await openSettings(page, "Subtitle settings");
    const panel = page.getByRole("group", { name: "Subtitle settings" });
    await expect(panel.getByLabel("Size (%)")).toHaveValue("150");
    await expect(panel.getByLabel("Delay (s)")).toHaveValue("2");
    await page.keyboard.press("Escape");
  }
  await expect(shown(bo)).toHaveText("Line at 40 s"); // Bo's own choice stays as well

  await press(host, "Play");
  await Promise.all([host, ana, late].map((page) => expectPlaying(page)));
  const delays = await Promise.all([host, ana, late].map(soundDelay));
  console.log(`sound after the refresh is ${delays.map((delay) => delay.toFixed(0)).join(", ")} ms late`);
  for (const delay of delays) {
    expect(Math.abs(delay - 300)).toBeLessThan(100);
  }
  await expectPitch(bo, LOW); // Still the host's choice of audio

  // Another film keeps only how subtitles look, also after a second refresh
  await host.getByLabel("Change film").setInputFiles(fixture("h264-aac.mkv"));
  await expect(ana.getByText("h264-aac.mkv")).toBeAttached();
  await host.reload();
  await host.getByLabel("Pick the film again").setInputFiles(fixture("h264-aac.mkv"));
  await expect(audio(host)).toBeVisible({ timeout: 20_000 });
  await expect(subtitles(host)).not.toContainText("own.srt");
  await openSettings(host, "Audio delay");
  await expect(host.getByRole("group", { name: "Audio delay" }).getByLabel("Delay (s)")).toHaveValue("0");
});

/** How far the beeps are behind the flashes, in milliseconds. They're at the same time in the film. */
async function soundDelay(page: Page): Promise<number> {
  const offsets = (await measureSync(page, 5)).flatMap(({ beepOffset }) => beepOffset ?? []);
  offsets.sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length / 2)] ?? NaN;
}

for (const file of ["h264-aac.mkv", "h264-ac3.mkv"]) {
  test(`sound delay in ${file} follows the host until someone sets their own`, async ({ browser }) => {
    const { host, guests } = await openRoomWith(browser, ["Ana", "Bo"], file);
    const [ana, bo] = guests as [Page, Page];
    const everyone = [host, ana, bo];
    for (const page of everyone) {
      await openSettings(page, "Audio delay");
    }
    await setTo(host, "Delay (s)", 0.3);
    await setTo(ana, "Delay (s)", -0.2);
    await host.waitForTimeout(1500);
    await press(host, "Play"); // From the very beginning, where a late sound leaves a gap
    await Promise.all(everyone.map((page) => expectPlaying(page)));
    const [atHost, atAna, atBo] = await Promise.all(everyone.map(soundDelay));
    console.log(`${file}: sound at the host ${atHost} ms, Ana ${atAna} ms, Bo ${atBo} ms`);
    expect(Math.abs(atHost! - 300)).toBeLessThan(100);
    expect(Math.abs(atAna! + 200)).toBeLessThan(100);
    expect(Math.abs(atBo! - 300)).toBeLessThan(100);

    await press(ana, "Use host's settings");
    await seekTo(host, 60);
    await Promise.all(everyone.map((page) => expectPlaying(page)));
    const after = await Promise.all(everyone.map(soundDelay));
    console.log(`${file}: after a seek ${after.join(", ")} ms`);
    for (const delay of after) {
      expect(Math.abs(delay - 300)).toBeLessThan(100);
    }
  });
}

// AAC is copied and AC-3 converted, and both need silence before the first sound
for (const file of ["h264-aac.mkv", "h264-ac3.mkv"]) {
  test(`a long sound delay in ${file} is right from the very start`, async ({ browser }) => {
    const { host } = await openRoomWith(browser, ["Ana"], file);
    await openSettings(host, "Audio delay");
    await setTo(host, "Delay (s)", 5.3);
    await host.waitForTimeout(1500);
    await host.locator("video").evaluate(async (video: HTMLVideoElement) => {
      const context = new AudioContext();
      await context.resume();
      const analyser = new AnalyserNode(context, { fftSize: 256 });
      context.createMediaElementSource(video).connect(analyser).connect(context.destination);
      const samples = new Float32Array(analyser.fftSize);
      const store = window as unknown as { heardAt?: number };
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        if (samples.some((sample) => Math.abs(sample) > 0.05)) {
          store.heardAt = video.currentTime;
          clearInterval(timer);
        }
      }, 3);
    });
    await press(host, "Play");
    await expect.poll(() => currentTime(host), { timeout: 15_000 }).toBeGreaterThan(7);
    const heardAt = await host.evaluate(() => (window as unknown as { heardAt?: number }).heardAt);
    console.log(`${file}: first sound at ${heardAt?.toFixed(2)} s`); // The film's first beep is at 0 s
    expect(Math.abs(heardAt! - 5.3)).toBeLessThan(0.15);
  });
}

test("the host can add a subtitle file, shown as plain text to everyone, including late joiners", async ({
  browser,
}) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana"]);
  const add = (name: string, text: string | Buffer) =>
    host
      .getByLabel("Add subtitles")
      .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text as string) });
  await add("empty.srt", "nothing here");
  await expect(host.getByRole("status")).toHaveText("No subtitles found in empty.srt.");
  await add("own.srt", "1\n00:00:00,000 --> 00:00:30,000\n<b>Tom</b> & <img src=x onerror=alert(1)> 3 < 4\n");
  const late = await openPage(browser, "late");
  await askToJoin(late, link, "Lee");
  await letIn(host, "Lee");
  await expectInRoom(late);
  for (const page of [host, ...guests, late]) {
    await expect(shown(page)).toHaveText("Tom &  3 < 4");
    expect(await shown(page).locator("img").count()).toBe(0);
    await expect(subtitles(page)).toContainText("own.srt");
  }
});

test("an iPhone's own fullscreen player gets the subtitles", async ({ browser }) => {
  const { host } = await openRoomWith(browser, ["Ana"], TWO);
  await subtitles(host).selectOption({ label: "English (SRT)" });
  const cues = () =>
    host.locator("video").evaluate((video: HTMLVideoElement) => {
      const [track] = video.textTracks;
      return (
        track && { mode: track.mode, count: track.cues?.length, first: (track.cues?.[0] as VTTCue | undefined)?.text }
      );
    });
  await host.locator("video").evaluate((video) => video.dispatchEvent(new Event("webkitbeginfullscreen")));
  await expect.poll(cues).toEqual({ mode: "showing", count: 24, first: "Line at 0 s" });
  await host.locator("video").evaluate((video) => video.dispatchEvent(new Event("webkitendfullscreen")));
  await expect.poll(async () => (await cues())?.mode).toBe("disabled");
});

test("chat reaches everyone in order, as plain text, under the sender's real name", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  const say = async (page: Page, text: string) => {
    await page.getByRole("textbox", { name: "Message" }).fill(text);
    await page.getByRole("textbox", { name: "Message" }).press("Enter");
  };
  const lines = (page: Page) => page.getByRole("log").getByRole("listitem");
  await say(ana, "  hello <b>there</b>  ");
  await expect(lines(host)).toHaveCount(1);
  await say(host, "hi");
  for (const page of [host, ana]) {
    await expect(lines(page)).toHaveText([/^Ana .*hello <b>there<\/b>$/, /^Hana .*hi$/]);
  }

  const late = await openPage(browser, "late");
  await askToJoin(late, link, "Lee");
  await letIn(host, "Lee");
  await expect(lines(late)).toHaveCount(2);

  for (let i = 1; i <= 5; i++) {
    await say(host, `again ${i}`);
  }
  await expect(host.getByRole("alert")).toHaveText("Wait a few seconds before sending more.");
  await expect(lines(ana)).toHaveCount(6); // Five of the host's, and Ana's

  await host.reload();
  await expect(host.getByText("Carry on with your last room")).toBeVisible();
  await host.getByLabel("Pick the film again").setInputFiles("test/fixtures/media/h264-aac.mkv");
  await expect(lines(host)).toHaveCount(6);
  await expect(person(host, "Ana")).toBeVisible({ timeout: 20_000 });
  await say(host, "back");
  await expect(lines(ana)).toHaveCount(7);
});

test("everyone sees everyone's stats, without addresses", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana", "Bo"], "h264-dts.mkv");
  await press(host, "Play");
  for (const page of [host, ...guests]) {
    await page.getByText("Advanced info", { exact: true }).click();
    const rows = page.getByRole("table").getByRole("row");
    await expect(rows).toHaveCount(4);
    await expect(rows.filter({ hasText: "Ana" }).last()).toContainText("Direct");
    await expect(page.getByText("The film needs 1.4 Mbps per person.")).toBeVisible();
    expect(await page.locator(".stats").innerText()).not.toMatch(/\d+\.\d+\.\d+\.\d+|[0-9a-f]+:[0-9a-f]*:[0-9a-f]/i);
  }
});

for (const megabits of [1, 2]) {
  test(`stats match a connection limited to ${megabits} Mbps`, async ({ browser }) => {
    const { host, guests } = await openRoomWith(browser, ["Ana"], "h264-dts.mkv");
    const [ana] = guests as [Page];
    // The browser's own throttling doesn't touch WebRTC, so the host's film channel is slowed down instead
    await host.evaluate(
      (bytesPerSecond) => {
        const { send } = RTCDataChannel.prototype;
        let freeAt = 0;
        RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
          if (this.label !== "film") {
            return send.call(this, data);
          }
          const now = performance.now();
          freeAt = Math.max(freeAt, now) + ((data as ArrayBuffer).byteLength / bytesPerSecond) * 1000;
          setTimeout(() => this.readyState === "open" && send.call(this, data), freeAt - now);
        };
      },
      (megabits * 1e6) / 8,
    );
    await ana.getByText("Advanced info", { exact: true }).click();
    await seekTo(host, 60);
    await ana.waitForTimeout(9000); // Until the measurement holds nothing from before
    const row = ana.getByRole("table").getByRole("row").filter({ hasText: "Ana" }).last();
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(Number(/([\d.]+) Mbps/.exec(await row.innerText())![1]));
      await ana.waitForTimeout(2000);
    }
    console.log(`limited to ${megabits} Mbps, stats said ${seen.join(", ")}`);
    for (const speed of seen) {
      expect(Math.abs(speed - megabits) / megabits).toBeLessThanOrEqual(0.2);
    }
  });
}
