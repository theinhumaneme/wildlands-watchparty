import { expect, test, type Page } from "@playwright/test";
import { openRoomWith, person, press } from "./people";
import { askToJoin, currentTime, expectInRoom, expectPlaying, letIn, openPage, seekTo } from "./room";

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

test("each person can shift their own subtitles", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"], TWO);
  const [ana] = guests as [Page];
  await subtitles(host).selectOption({ label: "English (SRT)" });
  await seekTo(host, 42); // The moment it ends
  await expect.poll(() => currentTime(ana)).toBeCloseTo(42, 1);
  await expect(shown(ana)).toBeEmpty();
  await press(ana, "Subtitles later");
  await expect(shown(ana)).toHaveText("Line at 40 s");
  await expect(shown(host)).toBeEmpty();
  await ana.getByLabel("Subtitle delay in seconds").fill("-3");
  await expect(shown(ana)).toHaveText("Line at 45 s");
  await ana.getByLabel("Subtitle delay in seconds").fill("500");
  await expect(ana.getByLabel("Subtitle delay in seconds")).toHaveValue("60");
});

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
    await page.getByText("Stats", { exact: true }).click();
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
    await ana.getByText("Stats", { exact: true }).click();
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
