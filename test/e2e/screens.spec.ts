import { mkdtemp, open, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import { openFirefox, control, openRoomWith, person, press, resumeFilm, stopFilm } from "./people";
import {
  askToJoin,
  currentTime,
  expectInRoom,
  expectPlaying,
  fixture,
  letIn,
  openFilm,
  openPage,
  seekTo,
  openEmpty,
  pickFilm,
} from "./room";

test("advanced info shows what's in a film", async ({ browser }) => {
  const page = await openPage(browser, "host");
  await openFilm(page, "h264-two-audio-subs.mkv");
  await page.getByText("Advanced info", { exact: true }).click({ timeout: 20_000 });
  const info = page.locator(".stats");
  await expect(info).toContainText("H.264, 8-bit, 640 × 360");
  await expect(info).toContainText("English (AAC stereo), Japanese (AAC stereo)");
  await expect(info).toContainText("English (SRT), Japanese (ASS)");
  await expect(info).toContainText("9 friends");
  await page.getByLabel("Change film").setInputFiles(fixture("hevc10-aac.mkv"));
  await expect(info).toContainText("HEVC, 10-bit");
});

test("the sheet grows into the screen for everyone, except for who doesn't want things to move", async ({
  browser,
}) => {
  const count = (page: Page) =>
    page.addInitScript(() => {
      const start = document.startViewTransition.bind(document);
      const counted = Object.assign(window, { changes: 0 });
      document.startViewTransition = (update) => {
        counted.changes++;
        return start(update);
      };
    });
  const changes = (page: Page) => page.evaluate(() => (window as unknown as { changes: number }).changes);
  const host = await openPage(browser, "host", count);
  const ana = await openPage(browser, "Ana", count);
  const bo = await openPage(browser, "Bo", async (page) => {
    await count(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });
  const link = await openEmpty(host);
  for (const [page, name] of [
    [ana, "Ana"],
    [bo, "Bo"],
  ] as const) {
    await askToJoin(page, link, name);
    await letIn(host, name);
    await expect(page.getByText("Hana hasn't picked a film yet.")).toBeVisible({ timeout: 20_000 });
  }
  await expect(host.locator(".friend")).toHaveCount(3); // Everyone in the room is at the fire
  await pickFilm(host, fixture("h264-aac.mkv"));
  await expectInRoom(ana);
  await expectInRoom(bo);
  await press(host, "Play");
  for (const page of [host, ana, bo]) {
    await expectPlaying(page);
  }
  expect([await changes(host), await changes(ana), await changes(bo)]).toEqual([1, 1, 0]);
});

test("a click ends the reveal at once", async ({ browser }) => {
  const page = await openPage(browser, "host");
  await openEmpty(page);
  await pickFilm(page, fixture("h264-aac.mkv"));
  const isRevealing = () =>
    page.evaluate(() => !!(document as { activeViewTransition?: ViewTransition | null }).activeViewTransition);
  await expect.poll(isRevealing, { intervals: [20] }).toBe(true);
  await page.waitForTimeout(100);
  expect(await isRevealing()).toBe(true);
  await page.mouse.click(300, 300);
  await page.waitForTimeout(100);
  expect(await isRevealing()).toBe(false);
});

test("a file that can't be used says why, and another can be picked", async ({ browser }) => {
  const page = await openPage(browser, "host");
  await openEmpty(page);
  await pickFilm(page, { name: "notes.mkv", mimeType: "video/x-matroska", buffer: Buffer.from("not a film") });
  await expect(page.getByRole("status")).toHaveClass(/error/);
  await expect(page.locator(".pick").getByRole("status")).toContainText("Choose another MP4 or MKV file");
  await pickFilm(page, fixture("h264-aac.mp4"));
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("");
});

test("a film can be dropped on the page", async ({ browser }) => {
  const page = await openPage(browser, "host");
  await openEmpty(page);
  await page.getByLabel("MP4 or MKV file").evaluate((input) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["not a film"], "dropped.mkv"));
    input.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("status")).toHaveClass(/error/);
});

test("a film too large for most connections gets a warning, but can be used", async ({ browser }) => {
  const folder = await mkdtemp(join(tmpdir(), "wildlands-"));
  try {
    // Two minutes in a gigabyte, most of it empty and taking no space on the disk
    const large = join(folder, "large.mp4");
    await copyFile(fixture("h264-aac.mp4"), large);
    const handle = await open(large, "r+");
    const { size } = await handle.stat();
    const free = Buffer.from([0, 0, 0, 1, ...Buffer.from("free"), 0, 0, 0, 0, 0x40, 0, 0, 0]);
    await handle.write(free, 0, free.length, size);
    await handle.truncate(size + 0x40000000);
    await handle.close();
    const page = await openPage(browser, "host");
    await openEmpty(page);
    await pickFilm(page, large);
    await expect(page.getByText(/most connections can't send it fast enough/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  } finally {
    await rm(folder, { recursive: true });
  }
});

for (const device of ["iPhone 15", "iPad Pro 11", "Pixel 7"]) {
  test(`${device}: can host a room, but not play a film for it`, async ({ browser }) => {
    const { defaultBrowserType: _, ...options } = devices[device]!;
    const phone = await (await browser.newContext(options)).newPage();
    const link = await openEmpty(phone);
    await expect(phone.getByText(/^Films play from a computer/)).toBeVisible();
    await expect(phone.locator("input[type=file]")).toHaveCount(0);
    await expectFits(phone);
    const guest = await openPage(browser, "guest");
    await askToJoin(guest, link, "Ana");
    await letIn(phone, "Ana");
    await expect(guest.getByText("Hana hasn't picked a film yet.")).toBeVisible();
    await expectFits(phone);
  });
}

test("a guest whose browser can't play the film is told what to do, and the host sees it", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana"]);
  const bo = await openPage(browser, "bo", (page) =>
    page.route("**/codec/*.mp4", (route) => route.fulfill({ body: "broken", contentType: "video/mp4" })),
  );
  await askToJoin(bo, link, "Bo");
  await letIn(host, "Bo");
  await expect(bo.getByRole("status")).toHaveText(
    /^This browser can't play this film's video \(H\.264\)\. Open this page in the latest Chrome/,
  );
  await expect(person(host, "Bo")).toContainText("can't play this film");
  await press(host, "Play");
  await expectPlaying(guests[0]!); // Nobody waits for Bo
  await bo.getByRole("textbox", { name: "Message" }).fill("I'll switch browsers");
  await bo.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(host.getByRole("log")).toContainText("I'll switch browsers");
});

test("a guest who gets the chat but not the film is told so, and goes on if it comes after all", async ({
  browser,
}) => {
  const host = await openPage(browser, "host", control);
  const link = await openEmpty(host);
  const guest = await openPage(browser, "guest");
  await askToJoin(guest, link, "Ana");
  await letIn(host, "Ana");
  await expect(guest.getByText("Hana hasn't picked a film yet.")).toBeVisible({ timeout: 20_000 });
  await stopFilm(host);
  await pickFilm(host, fixture("h264-aac.mkv"));
  await expect(person(host, "Ana")).toContainText("checking the film");
  await expect(guest.getByRole("status")).toContainText("The film isn't getting through", { timeout: 25_000 });
  await expect(person(host, "Ana")).toContainText("can't get the film to open");
  await resumeFilm(host);
  await expectInRoom(guest);
  await expect(guest.getByRole("status")).toHaveText("");
  await expect(person(host, "Ana")).not.toContainText("film");
});

test("a guest in Firefox watches along, also after a skip in an HEVC film", async ({ browser }) => {
  const firefoxBrowser = await openFirefox();
  try {
    const { host, link } = await openRoomWith(browser, [], "hevc10-aac.mkv");
    const ana = await (await firefoxBrowser.newContext({ permissions: [] })).newPage();
    await askToJoin(ana, link, "Ana");
    await letIn(host, "Ana");
    await expectInRoom(ana);
    await press(host, "Play");
    await expectPlaying(host);
    await expectPlaying(ana);
    // Firefox can't start in the middle of such a film, so it loads what's between as well
    await seekTo(host, 80);
    await expect.poll(() => currentTime(ana), { timeout: 20_000 }).toBeGreaterThan(80);
    await expectPlaying(ana);
    await expect(person(host, "Ana")).not.toContainText("can't play");
  } finally {
    await firefoxBrowser.close();
  }
});

test("a guest who can't connect is told so", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await openPage(browser, "host");
  const link = await openFilm(host, "h264-aac.mkv");
  const guest = await openPage(browser, "guest", (page) =>
    page.addInitScript(() => {
      // Allows only a relay, and there is none here
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(options?: RTCConfiguration) {
          super({ ...options, iceTransportPolicy: "relay" });
        }
      };
    }),
  );
  await askToJoin(guest, link, "Ana");
  await letIn(host, "Ana");
  await expect(guest.getByRole("status")).toHaveText(/^Couldn't connect to the host\. Trying again\./, {
    timeout: 90_000,
  });
});

test("everything works with only a keyboard, and focus can be seen", async ({ browser }) => {
  const host = await openPage(browser, "host");
  const link = await openFilm(host, "h264-aac.mkv");
  const guest = await openPage(browser, "guest");
  await guest.goto(link);
  await tabTo(guest, "Your name");
  await guest.keyboard.type("Ana");
  await guest.keyboard.press("Enter");
  await expect(host.getByText("Ana wants to join")).toBeVisible();
  await tabTo(host, "Let in");
  await host.keyboard.press("Enter");
  await expectInRoom(guest);

  await tabTo(guest, "Play");
  await guest.keyboard.press("Space"); // The button's own key, which mustn't count twice
  await expectPlaying(host);
  await guest.evaluate(() => (document.activeElement as HTMLElement).blur());
  await guest.keyboard.press("Space");
  await expect(host.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  const before = await currentTime(host);
  await guest.keyboard.press("ArrowRight");
  await guest.keyboard.press("ArrowRight");
  await expect.poll(() => currentTime(host)).toBeCloseTo(before + 20, 0);
  await guest.keyboard.press("ArrowLeft");
  await expect.poll(() => currentTime(host)).toBeCloseTo(before + 10, 0);
  await tabTo(guest, "Position");
  await guest.keyboard.press("ArrowRight"); // Once, not also as a shortcut
  await expect.poll(() => currentTime(host)).toBeCloseTo(before + 20, 0);

  const isMuted = () => guest.locator("video").evaluate((video: HTMLVideoElement) => video.muted);
  await guest.keyboard.press("m");
  expect(await isMuted()).toBe(true);
  await guest.keyboard.press("f");
  await expect.poll(() => guest.evaluate(() => document.fullscreenElement?.className)).toContain("player");
  await guest.keyboard.press("f");
  await expect.poll(() => guest.evaluate(() => document.fullscreenElement)).toBeNull();

  await tabTo(guest, "Message");
  await guest.keyboard.type("my film");
  expect(await guest.getByRole("textbox", { name: "Message" }).inputValue()).toBe("my film");
  expect(await isMuted()).toBe(true); // Typing an m or a space did nothing to the film
  await expect(host.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await guest.keyboard.press("Enter");
  await expect(host.getByRole("log")).toContainText("my film");
});

test("the controls go away while the film plays, and come back", async ({ browser }) => {
  const { host } = await openRoomWith(browser, ["Ana"]);
  const controls = host.locator(".controls");
  await press(host, "Play");
  await host.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(controls).toHaveCSS("opacity", "0", { timeout: 8000 });
  await host.mouse.move(300, 300);
  await expect(controls).toHaveCSS("opacity", "1");
  await press(host, "Pause");
  await host.waitForTimeout(3500);
  await expect(controls).toHaveCSS("opacity", "1");
});

test("fullscreen shows only the film, with tracks behind a button", async ({ browser }) => {
  const { host } = await openRoomWith(browser, ["Ana"], "h264-two-audio-subs.mkv");
  await expect(host.getByText("h264-two-audio-subs.mkv")).toBeHidden(); // Only in "Advanced info"
  await press(host, "Fullscreen");
  const chosen = host.getByLabel("Subtitles", { exact: true });
  await expect(chosen).toBeHidden();
  await expect(host.locator(".controls")).toHaveCSS("opacity", "0", { timeout: 8000 }); // Also while it's paused

  await host.mouse.move(400, 300);
  await expect(host.locator(".controls")).toHaveCSS("opacity", "1");
  await press(host, "Audio and subtitles");
  await chosen.selectOption({ label: "English (SRT)" });
  await expect(host.locator(".subtitles")).toHaveText("Line at 0 s");
  await press(host, "Subtitle settings");
  await press(host, "Larger subtitles");
  await expect(host.getByRole("group", { name: "Subtitle settings" })).toBeVisible();
  await host.mouse.click(300, 200);
  await expect(chosen).toBeHidden();

  await host.evaluate(() => document.exitFullscreen());
  await expect(chosen).toBeVisible();
});

test("the controls stay while one of them is used with the keyboard", async ({ browser }) => {
  const page = await openPage(browser, "host");
  await openFilm(page, "h264-aac.mkv");
  await press(page, "Play");
  await press(page, "Fullscreen");
  await tabTo(page, "Position");
  await page.waitForTimeout(4000);
  await expect(page.locator(".controls")).toHaveCSS("opacity", "1");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator(".controls")).toHaveCSS("opacity", "0");
});

test("the message field doesn't move, and new messages don't pull anyone away from older ones", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await ana.setViewportSize({ width: 375, height: 740 });
  const place = () =>
    ana.evaluate(
      () => document.querySelector("#message")!.getBoundingClientRect().top + document.scrollingElement!.scrollTop,
    );
  const say = async (page: Page, text: string) => {
    await page.getByRole("textbox", { name: "Message" }).fill(text);
    await page.getByRole("textbox", { name: "Message" }).press("Enter");
    await expect(ana.getByRole("log")).toContainText(text);
  };
  await ana.waitForTimeout(300); // The layout settles
  const before = await place();
  await say(ana, "First");
  expect(await place()).toBeCloseTo(before, 0);

  await say(host, "word ".repeat(150));
  const log = ana.getByRole("log");
  const fromEnd = () => log.evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight);
  const scrollUp = async () => {
    await log.evaluate((list) => list.scrollTo(0, 0));
    await ana.waitForTimeout(100); // The page hears of it a moment later
  };
  expect(await fromEnd()).toBeLessThan(2);
  await scrollUp();
  await say(host, "Second");
  expect(await log.evaluate((list) => list.scrollTop)).toBe(0);
  await press(ana, "New messages");
  expect(await fromEnd()).toBeLessThan(2);
  await expect(ana.getByRole("button", { name: "New messages" })).toHaveCount(0);
  await scrollUp();
  await say(ana, "Third"); // One's own always shows
  await expect.poll(fromEnd).toBeLessThan(2);
});

test("the film never gets smaller at a wider tablet, and fills a phone on its side", async ({ browser }) => {
  const { host } = await openRoomWith(browser, []);
  await expectInRoom(host);
  const heightAt = async (width: number, height: number) => {
    await host.setViewportSize({ width, height });
    return (await host.locator("video").boundingBox())!.height;
  };
  expect(await heightAt(1024, 768)).toBeGreaterThanOrEqual(await heightAt(1023, 768));
  expect(await heightAt(852, 393)).toBeGreaterThan(393 * 0.8);
  expect(await heightAt(667, 375)).toBeGreaterThan(375 * 0.8);
});

test("everyone sees who is the host and what they are themselves", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  await expect(host.locator(".your-role")).toHaveText("Hana Host");
  await expect(guests[0]!.locator(".your-role")).toHaveText("Ana Member");
  for (const page of [host, guests[0]!]) {
    await expect(person(page, "Hana")).toContainText("Host");
    await expect(person(page, "Ana")).toContainText("Member");
  }
});

test("the invite link shows only if the browser won't copy it", async ({ browser }) => {
  const host = await openPage(browser, "host");
  const link = await openFilm(host, "h264-aac.mkv");
  await expect(host.locator("input[readonly]")).toHaveCount(0);
  await host.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("not allowed"))));
  await press(host, "Copy invite link");
  await expect(host.getByLabel("Link for your friends")).toHaveValue(link);
});

test("a tap on hidden controls only shows them", async ({ browser }) => {
  const { host, link } = await openRoomWith(browser, ["Ana"]);
  const context = await browser.newContext({
    ...devices["iPad Pro 11 landscape"],
    defaultBrowserType: undefined,
  } as object);
  const tablet = await context.newPage();
  await askToJoin(tablet, link, "Bo");
  await letIn(host, "Bo");
  await expectInRoom(tablet);
  await press(host, "Play");
  await expect(tablet.locator(".controls")).toHaveCSS("opacity", "0", { timeout: 10_000 });
  const box = (await tablet.getByRole("button", { name: "Pause" }).boundingBox())!;
  await tablet.touchscreen.tap(box.x + 20, box.y + 20);
  await expect(tablet.locator(".controls")).toHaveCSS("opacity", "1");
  await expectPlaying(host);
  await tablet.touchscreen.tap(box.x + 20, box.y + 20);
  await expect(host.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("every screen fits a phone 360 pixels wide, with chat below the film", async ({ browser }) => {
  const small = (page: Page) => page.setViewportSize({ width: 360, height: 640 });
  const host = await openPage(browser, "host", small);
  await host.goto("/");
  await expectFits(host);
  await openEmpty(host, "H".repeat(30));
  await expectFits(host);
  const link = await openFilm(host, "h264-two-audio-subs.mkv", "H".repeat(30));
  const guest = await openPage(browser, "guest", small);
  await guest.goto(link);
  await expectFits(guest);
  await askToJoin(guest, link, "W".repeat(30));
  await expect(host.getByText("wants to join")).toBeVisible();
  await expectFits(host);
  await expectFits(guest);
  await letIn(host, "W".repeat(5));
  await expectInRoom(guest);
  await host.getByLabel("Subtitles", { exact: true }).selectOption({ label: "English (SRT)" });
  await seekTo(host, 41);
  await guest.getByRole("textbox", { name: "Message" }).fill("w".repeat(200));
  await guest.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(host.getByRole("log")).toContainText("www");
  for (const page of [host, guest]) {
    await page.getByText("Advanced info", { exact: true }).click();
    await expectFits(page);
    const film = (await page.locator("video").boundingBox())!;
    const chat = (await page.getByRole("log").boundingBox())!;
    expect(chat.y).toBeGreaterThan(film.y + film.height);
    for (const settings of ["Audio delay", "Subtitle settings"]) {
      await page.getByRole("button", { name: settings }).click();
      await expect(page.getByRole("group", { name: settings })).toBeVisible();
      await expectFits(page);
      await page.keyboard.press("Escape");
    }
  }
});

test("nothing overlaps on narrow screens, and the people and the chat can be folded away", async ({ browser }) => {
  const { host, guests } = await openRoomWith(browser, ["Alexandra Montgomery"], "h264-two-audio-subs.mkv");
  const [guest] = guests as [Page];
  for (const page of [host, guest]) {
    for (const width of [320, 360, 390, 481, 600]) {
      await page.setViewportSize({ width, height: 700 });
      await expectFits(page);
      const [title, role] = await page.evaluate(() => {
        const text = document.createRange();
        text.selectNodeContents(document.querySelector("h1")!);
        return [text.getBoundingClientRect().right, document.querySelector(".your-role")!.getBoundingClientRect().left];
      });
      expect(role, `the name at ${width} pixels`).toBeGreaterThan(title!);
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll(".buttons button")].map((button) => button.getBoundingClientRect().top),
      );
      expect(Math.max(...rows) - Math.min(...rows), `the controls at ${width} pixels`).toBeLessThan(8);
    }
  }
  const chat = guest.getByRole("button", { name: /^Chat/ });
  await chat.click();
  await expect(guest.getByRole("log")).toBeHidden();
  await expect(guest.getByRole("textbox", { name: "Message" })).toBeHidden();
  await host.getByRole("textbox", { name: "Message" }).fill("Hello");
  await host.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(chat).toHaveText("Chat 1 new");
  await chat.click();
  await expect(guest.getByRole("log")).toContainText("Hello");
  await expect(chat).toHaveText("Chat");
  await guest.getByRole("button", { name: /^In the room/ }).click();
  await expect(person(guest, "Hana")).toBeHidden();
  await guest.setViewportSize({ width: 1280, height: 800 }); // Next to the film there's room for everything
  await expect(person(guest, "Hana")).toBeVisible();
  await expect(guest.getByRole("button", { name: /^In the room/ })).toHaveCount(0);
});

test("an incomplete link says so, and leads to the first page", async ({ page }) => {
  await page.goto("/r/abc#broken");
  await expect(page.getByRole("alert")).toContainText("This link is incomplete");
  await page.getByRole("link", { name: "Start your own room" }).click();
  await expect(page.getByRole("button", { name: "Create room" })).toBeVisible();
});

test("security headers are on every answer, and nothing comes from anywhere else", async ({ browser, baseURL }) => {
  const { origin, host: server } = new URL(baseURL!);
  const addresses: string[] = [];
  const violations: string[] = [];
  const watch = async (page: Page) => {
    page.on("request", (request) => addresses.push(request.url()));
    page.on("websocket", (socket) => addresses.push(socket.url()));
    page.on("console", (message) => /Content Security Policy/.test(message.text()) && violations.push(message.text()));
    page.on("response", (response) => {
      if (response.url().startsWith(origin)) {
        answers.push(response.allHeaders().then((headers) => ({ url: response.url(), headers })));
      }
    });
  };
  const answers: Promise<{ url: string; headers: Record<string, string> }>[] = [];
  const host = await openPage(browser, "host", watch);
  const link = await openFilm(host, "h264-ac3.mkv");
  const guest = await openPage(browser, "guest", watch);
  await askToJoin(guest, link, "Ana");
  await letIn(host, "Ana");
  await expectInRoom(guest);
  await press(host, "Play");
  await expectPlaying(guest);

  const outside = addresses.filter((address) => !/^(blob|data):/.test(address) && new URL(address).host !== server);
  expect(outside).toEqual([]);
  expect(violations).toEqual([]);
  const all = await Promise.all(answers);
  expect(all.length).toBeGreaterThan(5);
  for (const { url, headers } of all) {
    expect(headers["content-security-policy"], url).toContain("default-src 'none'");
    expect(headers["referrer-policy"], url).toBe("no-referrer");
    expect(headers["x-content-type-options"], url).toBe("nosniff");
  }
});

/** Presses Tab until something with this name has the focus, and checks that it can be seen. */
async function tabTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      const label = element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? element.textContent;
      return { label: label?.trim(), outline: getComputedStyle(element).outlineStyle };
    });
    if (focused.label === name) {
      expect(focused.outline).toBe("solid");
      return;
    }
  }
  throw new Error(`Tab never got to ${name}`);
}

/** Checks that nothing sticks out sideways, also when the page hides it. */
async function expectFits(page: Page): Promise<void> {
  const outside = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "main *:not(.glow, .hidden-label, .tip, [popover]:not(:popover-open) *, .wide *, option, svg *)",
      ),
    ]
      .filter((element) => {
        const { left, right, width } = element.getBoundingClientRect();
        return width > 0 && (left < -0.5 || right > innerWidth + 0.5);
      })
      .map(({ tagName, className }) => `${tagName}.${className}`),
  );
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
