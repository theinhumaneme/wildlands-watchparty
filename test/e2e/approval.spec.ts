import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import {
  copiedLink,
  askToJoin,
  currentTime,
  expectInRoom,
  expectPlaying,
  letIn,
  openFilm,
  openPage,
  openRoom,
  requestFrom,
  remove,
} from "./room";

const FILM = "h264-aac.mkv";
type Watched = { connections: RTCPeerConnection[] };

/** Keeps every peer connection the page makes. */
const watchConnections = (page: Page) =>
  page.addInitScript(() => {
    const store = window as unknown as Watched;
    store.connections = [];
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        store.connections.push(this);
      }
    };
  });

const connectionCount = (page: Page) => page.evaluate(() => (window as unknown as Watched).connections.length);
const members = (host: Page) => host.getByRole("region", { name: "In the room" }).getByRole("listitem");

test("nothing connects or shows before approval", async ({ browser }) => {
  const host = await openPage(browser, "host", watchConnections);
  const guest = await openPage(browser, "guest", watchConnections);
  const other = await openPage(browser, "other", watchConnections);
  const link = await openFilm(host, FILM);

  await askToJoin(guest, link, "Ana");
  await expect(requestFrom(host, "Ana")).toBeVisible();
  await guest.waitForTimeout(2000);
  expect(await guest.locator("body").innerText()).toMatch(
    /^Wildlands Watchparty\s+Waiting for the host to let you in\s+Cancel request$/,
  );
  expect(await Promise.all([connectionCount(host), connectionCount(guest)])).toEqual([0, 0]);

  await requestFrom(host, "Ana").getByRole("button", { name: "Turn away" }).click();
  await expect(guest.getByRole("status")).toHaveText("The host turned you away.");
  await expect(guest.getByRole("button", { name: /^Ask again in \d+ s$/ })).toBeDisabled();
  expect(await Promise.all([connectionCount(host), connectionCount(guest)])).toEqual([0, 0]);

  await askToJoin(other, link, "Bo");
  await letIn(host, "Bo");
  await expectInRoom(other);
  expect(await Promise.all([connectionCount(host), connectionCount(guest), connectionCount(other)])).toEqual([1, 0, 1]);
});

test("a guest who was turned away can't ask again for a minute, even after a refresh", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await openPage(browser, "host");
  const guest = await openPage(browser, "guest");
  const link = await openFilm(host, FILM);
  await askToJoin(guest, link, "Ana");
  await requestFrom(host, "Ana").getByRole("button", { name: "Turn away" }).click();
  const deniedAt = Date.now();
  await expect(guest.getByRole("status")).toHaveText("The host turned you away.");

  await guest.reload();
  await askToJoin(guest, link, "Ana again");
  await expect(requestFrom(host, "Ana again")).toBeVisible({ timeout: 90_000 });
  expect(Date.now() - deniedAt).toBeGreaterThan(59_000);
  await letIn(host, "Ana again");
  await expectInRoom(guest);
});

test("requests show in order over a fullscreen film that keeps playing, with names as plain text", async ({
  browser,
}) => {
  const { host } = await openRoom(browser, FILM);
  const link = await copiedLink(host);
  await host.getByRole("button", { name: "Play" }).click();
  await expectPlaying(host);
  await host.getByRole("button", { name: "Fullscreen" }).click();
  await expect.poll(() => host.evaluate(() => document.fullscreenElement?.className)).toBe("player");

  const names = ["<img src=x onerror=alert(1)>", "Bo", "Bo"];
  for (const [index, name] of names.entries()) {
    await askToJoin(await openPage(browser, `guest ${index}`), link, name);
    await expect(host.locator(".door")).toContainText(index === 0 ? "wants to join" : `${index} more at the door`);
  }
  const requests = host.getByRole("list", { name: "Requests to join" }).getByRole("listitem");
  await expect(requests).toHaveCount(1); // The others would cover the film
  await host.getByRole("button", { name: "2 more at the door" }).click();
  await expect(requests).toHaveText(names.map((name) => `${name} wants to joinLet inTurn away`));
  const button = requests.first().getByRole("button", { name: "Let in" });
  const isOnTop = await button.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  expect(isOnTop).toBe(true);
  await host.screenshot({ path: "test-results/requests-fullscreen.png" });
  await button.click();
  await expect(requests).toHaveCount(2);
  await expectPlaying(host);
  expect(await host.evaluate(() => document.fullscreenElement !== null)).toBe(true);
});

test("an eleventh person is told it's full, and removing someone makes space", async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await openPage(browser, "host");
  const link = await openFilm(host, FILM);
  const guests: Page[] = [];
  const others = ["Ana", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Ida", "Jo"];
  for (const name of others) {
    const guest = await openPage(browser, name);
    await askToJoin(guest, link, name);
    await letIn(host, name);
    await expectInRoom(guest);
    guests.push(guest);
  }
  for (const page of [host, ...guests]) {
    await expect(members(page).locator("bdi")).toHaveText(["Hana", ...others]);
  }
  await expect(members(guests[1]!).filter({ hasText: "(you)" })).toHaveText("Bo (you) Member");
  await expect(guests[1]!.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await host.getByRole("button", { name: "Play" }).click();
  await Promise.all([host, ...guests].map((page) => expectPlaying(page)));

  const late = await openPage(browser, "Kim");
  await askToJoin(late, link, "Kim");
  await expect(late.getByRole("status")).toHaveText("The room is full. Ask again when someone has left.");
  await expect(requestFrom(host, "Kim")).toHaveCount(0);

  const [ana] = guests as [Page];
  await host.getByRole("button", { name: "Remove Ana" }).click();
  const question = host.getByRole("group", { name: "Remove Ana" });
  await expect(question).toContainText("Remove Ana?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(members(host)).toHaveCount(10);
  await remove(host, "Ana");
  await expect(ana.getByRole("status")).toHaveText("The host removed you from the room.");
  await expect(ana.locator("video")).toBeHidden();
  await expect(members(host)).toHaveCount(9);

  await late.getByRole("button", { name: "Ask again" }).click();
  await letIn(host, "Kim");
  await expectInRoom(late);

  // Being removed also withdraws approval
  await guests[1]!.goto("about:blank");
  await expect(members(host)).toHaveCount(9);
  await ana.getByRole("button", { name: "Ask again" }).click();
  await expect(requestFrom(host, "Ana")).toBeVisible();

  // Someone whose computer goes away without hanging up is noticed too, just later
  await guests[2]!.context().close();
  await expect(members(host)).toHaveCount(8, { timeout: 25_000 });
  await expect(ana.getByRole("status")).toHaveText("Waiting for the host to let you in");
});

test("a guest can take their request back, and ask again with the same name", async ({ browser }) => {
  const host = await openPage(browser, "host");
  const link = await openFilm(host, FILM);
  const guest = await openPage(browser, "guest");
  await askToJoin(guest, link, "Ana");
  await expect(requestFrom(host, "Ana")).toBeVisible();
  await guest.getByRole("button", { name: "Cancel request" }).click();
  await expect(requestFrom(host, "Ana")).toHaveCount(0);
  await expect(guest.getByRole("textbox", { name: "Your name" })).toHaveValue("Ana");
  await guest.getByRole("button", { name: "Join" }).click();
  await letIn(host, "Ana");
  await expectInRoom(guest);
  await expect(guest.getByRole("button", { name: "Cancel request" })).toHaveCount(0);
});

test("an approved guest gets back in without asking, and only in their newest tab", async ({ browser }) => {
  const { host, guest } = await openRoom(browser, FILM);
  const link = guest.url();
  await guest.reload();
  await askToJoin(guest, link, "Ana");
  await expectInRoom(guest);
  await expect(members(host)).toHaveCount(2);

  const secondTab = await guest.context().newPage();
  await askToJoin(secondTab, link, "Ana");
  await expectInRoom(secondTab);
  await expect(guest.getByRole("status")).toHaveText("You're watching in another tab.");
  await expect(members(host)).toHaveCount(2);

  await guest.getByRole("button", { name: "Watch here instead" }).click();
  await expectInRoom(guest);
  await expect(secondTab.getByRole("status")).toHaveText("You're watching in another tab.");
});

test("a guest who asks while the host is offline is heard when the host is back", async ({ browser }) => {
  let isOnline = true;
  const sockets: WebSocketRoute[] = [];
  const host = await openPage(browser, "host", (page) =>
    page.routeWebSocket(/\/api\/rooms\//, (socket) => {
      if (isOnline) {
        sockets.push(socket, socket.connectToServer());
      } else {
        void socket.close();
      }
    }),
  );
  const guest = await openPage(browser, "guest");
  const link = await openFilm(host, FILM);
  await host.waitForTimeout(500); // Lets the room be created
  isOnline = false;
  await Promise.all(sockets.map((socket) => socket.close()));

  await askToJoin(guest, link, "Ana");
  await guest.waitForTimeout(3000);
  await expect(guest.getByRole("status")).toHaveText("Waiting for the host to let you in");
  await expect(requestFrom(host, "Ana")).toHaveCount(0);

  isOnline = true;
  await letIn(host, "Ana");
  await expectInRoom(guest);
});

test("a lost connection is replaced, and the guest keeps what it had loaded", async ({ browser }) => {
  const { host, guest } = await openRoom(browser, FILM, watchConnections);
  await host.getByRole("button", { name: "Play" }).click();
  await expectPlaying(guest);
  const video = guest.locator("video");
  const source = await video.getAttribute("src");
  const before = await currentTime(guest);
  await guest.evaluate(() => (window as unknown as Watched).connections[0]!.close());
  await expect.poll(() => connectionCount(guest)).toBe(2);

  // Well past the 30 seconds that were loaded when the connection was lost
  await expect.poll(() => currentTime(guest), { timeout: 60_000 }).toBeGreaterThan(before + 35);
  expect(await video.getAttribute("src")).toBe(source);
  await expect(members(host)).toHaveCount(2);
});

test("a room that doesn't exist and an incomplete link say so", async ({ browser }) => {
  const page = await openPage(browser, "guest");
  const link = await openFilm(await openPage(browser, "host"), FILM);
  const { origin, hash } = new URL(link);
  await askToJoin(page, `${origin}/r/${"A".repeat(22)}${hash}`, "Ana");
  await expect(page.getByRole("status")).toHaveText(
    "This room doesn't exist or has ended. Ask the host for a new link.",
  );
  await page.goto(link.slice(0, -5));
  await expect(page.getByRole("alert")).toContainText("This link is incomplete");
  await page.goto(link); // Only the part after the # changes
  await expect(page.getByRole("button", { name: "Join" })).toBeVisible();
});
