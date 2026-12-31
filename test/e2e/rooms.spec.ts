import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { openRoomWith, person, press } from "./people";
import {
  askToJoin,
  comeBack,
  copiedLink,
  currentTime,
  expectInRoom,
  expectPlaying,
  fixture,
  letIn,
  openEmpty,
  openPage,
  pickFilm,
  requestFrom,
  seekTo,
} from "./room";

const FILM = "h264-aac.mkv";

/** A host and guests in a room without a film. */
async function openEmptyWith(browser: Parameters<typeof openPage>[0], names: string[]) {
  const host = await openPage(browser, "host");
  const link = await openEmpty(host);
  const guests: Page[] = [];
  for (const name of names) {
    const guest = await openPage(browser, name);
    await askToJoin(guest, link, name);
    await letIn(host, name);
    await expect(person(guest, name)).toBeVisible();
    guests.push(guest);
  }
  return { host, guests, link };
}

const say = async (page: Page, text: string) => {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("textbox", { name: "Message" }).press("Enter");
};
const chat = (page: Page) => page.getByRole("log");
const role = (page: Page) => page.locator(".your-role");
const makeHost = async (page: Page, name: string) => {
  await press(page, `Make ${name} the host`);
  await press(page, "Make host");
};
const names = (page: Page) => page.getByRole("region", { name: "In the room" }).getByRole("listitem").locator("bdi");
const TAKEOVER = { timeout: 60_000 };

test("a room starts without a film, and plays one after another", async ({ browser }) => {
  const { host, guests, link } = await openEmptyWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await expect(ana.getByText("Hana hasn't picked a film yet.")).toBeVisible();
  await expect(ana.locator("video")).toBeHidden();
  await say(ana, "what are we watching?");
  await expect(chat(host)).toContainText("what are we watching?");
  await host.screenshot({ path: "test-results/room-empty-host.png" });
  await ana.screenshot({ path: "test-results/room-empty-guest.png" });

  await pickFilm(host, fixture(FILM));
  await expectInRoom(ana);
  await press(ana, "Play");
  await Promise.all([host, ana].map((page) => expectPlaying(page)));
  await host.getByLabel("Change film").setInputFiles(fixture("h264-gop10.mkv"));
  await expect(ana.getByText("h264-gop10.mkv")).toBeAttached();
  await expect(person(host, "Ana")).not.toContainText("loading");
  await press(host, "Play");
  await Promise.all([host, ana].map((page) => expectPlaying(page)));
  expect(await copiedLink(host)).toBe(link);
  await expect(chat(ana)).toContainText("what are we watching?");
});

test("a full room with a long chat fits its panel, and everyone follows a new host", async ({ browser }) => {
  test.setTimeout(150_000);
  const { host, guests } = await openEmptyWith(browser, [
    "Ana",
    "Bo",
    "Cy",
    "Christopher-Alexander",
    "Ed",
    "Flo",
    "Gus",
    "Ida",
    "Jo",
  ]);
  for (let i = 0; i < 5; i++) {
    await say(host, `message ${i}\n`.repeat(5));
  }
  await expect(chat(host)).toContainText("message 4");
  const fits = async () => {
    const panel = (await host.locator(".side").boundingBox())!;
    const form = (await host.locator(".talk form").boundingBox())!;
    expect(form.y + form.height).toBeLessThan(panel.y + panel.height);
    expect(panel.height).toBeLessThan(800);
  };
  await fits();
  await host.screenshot({ path: "test-results/room-full.png" });
  await pickFilm(host, fixture(FILM));
  await expect(host.getByRole("button", { name: "Play" })).toBeVisible();
  await press(host, "Make Bo the host");
  await fits();
  await host.waitForTimeout(500); // Until it has faded in
  await host.screenshot({ path: "test-results/room-full-film.png" });
  await press(host, "Make host");
  for (const page of [host, ...guests]) {
    await expect(names(page)).toHaveCount(10, { timeout: 30_000 });
    await expect(names(page).first()).toHaveText("Bo");
  }
});

test("the host can make someone else the host, and get it back", async ({ browser }) => {
  const { host, guests, link } = await openRoomWith(browser, ["Ana", "Bo"]);
  const [ana, bo] = guests as [Page, Page];
  await say(bo, "before");
  await expect(chat(ana)).toContainText("before");
  await seekTo(host, 40);
  await press(host, "Play");
  await expectPlaying(ana);
  await expect(ana.getByRole("button", { name: /^(Make|Remove) / })).toHaveCount(0);
  await makeHost(host, "Ana");

  await expect(role(ana)).toHaveText("Ana Host");
  await expect(role(host)).toHaveText("Hana Member");
  await expect(ana.getByRole("status")).toHaveText("You're the host now.");
  for (const page of [host, bo]) {
    await expect(page.getByRole("status")).toHaveText("Ana is the host now.");
    await expect(page.getByText("Ana hasn't picked a film yet.")).toBeVisible();
  }
  for (const page of [ana, host, bo]) {
    await expect(names(page)).toHaveText(["Ana", "Hana", "Bo"]);
    await expect(chat(page)).toContainText("before");
  }
  await ana.screenshot({ path: "test-results/room-new-host.png" });

  // A film the new host has too goes on from where it was
  await expect(ana.getByText(`Choose your copy of ${FILM} to go on from 00:00:4`)).toBeVisible();
  await pickFilm(ana, fixture(FILM));
  await expectInRoom(bo);
  await expect(person(ana, "Bo")).not.toContainText("loading");
  await expect(person(ana, "Hana")).not.toContainText("loading");
  await press(host, "Play");
  await Promise.all([ana, host, bo].map((page) => expectPlaying(page)));
  expect(await currentTime(bo)).toBeGreaterThan(39);

  // The first link still works, and it's the new host who lets people in and removes them
  expect(await copiedLink(ana)).toBe(link);
  const cy = await openPage(browser, "Cy");
  await askToJoin(cy, link, "Cy");
  await expect(requestFrom(host, "Cy")).toHaveCount(0);
  await letIn(ana, "Cy");
  await expectInRoom(cy);
  await press(ana, "Remove Bo");
  await expect(bo.getByRole("status")).toHaveText("The host removed you from the room.");

  await makeHost(ana, "Hana");
  await expect(role(host)).toHaveText("Hana Host");
  await expect(role(ana)).toHaveText("Ana Member");
  await expect(names(host)).toHaveText(["Hana", "Ana", "Cy"]);
  await bo.getByRole("button", { name: "Ask again" }).click();
  await letIn(host, "Bo"); // Being removed counts under every host
  await expect(person(bo, "Bo")).toBeVisible();
});

test("when the host goes, whoever has been there longest takes over, and the host returns as a member", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { host, guests, link } = await openRoomWith(browser, ["Ana", "Bo"]);
  const [ana, bo] = guests as [Page, Page];
  await seekTo(host, 30);
  await say(host, "hello");
  await expect(chat(bo)).toContainText("hello");
  await host.goto("about:blank");
  const goneAt = Date.now();
  await expect(bo.getByRole("status")).toHaveText("Waiting for the host to come back");
  await expect(role(ana)).toHaveText("Ana Host", TAKEOVER);
  expect(Date.now() - goneAt).toBeGreaterThan(29_000);
  await expect(bo.getByRole("status")).toHaveText("Ana is the host now.", { timeout: 20_000 });
  await expect(role(bo)).toHaveText("Bo Member");
  await expect(names(bo)).toHaveText(["Ana", "Bo"]);

  await host.goto("/");
  await press(host, "Go back in");
  await expect(role(host)).toHaveText("Hana Member", { timeout: 20_000 });
  await expect(names(ana)).toHaveText(["Ana", "Hana", "Bo"]);
  await expect(chat(host)).toContainText("hello");

  // A chain of hosts, and someone new with the first link
  await makeHost(ana, "Bo");
  await expect(role(bo)).toHaveText("Bo Host");
  const cy = await openPage(browser, "Cy");
  await askToJoin(cy, link, "Cy");
  await letIn(bo, "Cy");
  await expect(names(cy)).toHaveText(["Bo", "Hana", "Ana", "Cy"]);
  await pickFilm(bo, fixture(FILM));
  await expectInRoom(cy);
  await press(cy, "Play");
  await Promise.all([bo, cy, ana, host].map((page) => expectPlaying(page)));
});

test("a host who refreshes in time stays the host", async ({ browser }) => {
  test.setTimeout(120_000);
  const { host, guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await host.reload();
  await comeBack(host, FILM);
  await expect(person(host, "Ana")).toBeVisible({ timeout: 20_000 });
  await ana.waitForTimeout(40_000);
  await expect(role(host)).toHaveText("Hana Host");
  await expect(role(ana)).toHaveText("Ana Member");
});

test("an empty room can be opened again from its link, by anyone who was in it", async ({ browser }) => {
  test.setTimeout(180_000);
  const { host, guests, link } = await openEmptyWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await say(ana, "see you tomorrow");
  await expect(chat(host)).toContainText("see you tomorrow");
  await expect(chat(ana)).toContainText("see you tomorrow");
  await host.goto("about:blank");
  await ana.goto("about:blank");
  await ana.waitForTimeout(31_000);

  const stranger = await openPage(browser, "stranger");
  await askToJoin(stranger, link, "Eve");
  await stranger.waitForTimeout(10_000);
  await expect(stranger.getByRole("status")).toHaveText("Waiting for the host to let you in");

  await ana.goto(link);
  await expect(ana.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await press(ana, "Join"); // Remembers the name
  await expect(role(ana)).toHaveText("Ana Host", { timeout: 20_000 });
  await expect(chat(ana)).toContainText("see you tomorrow");
  await letIn(ana, "Eve");
  await expect(names(stranger)).toHaveText(["Ana", "Eve"]);

  await host.goto(link);
  await press(host, "Join");
  await expect(role(host)).toHaveText("Hana Member", { timeout: 20_000 });
  await expect(names(host)).toHaveText(["Ana", "Hana", "Eve"]);
});

test("someone who was removed has to ask a new host too, even one who hadn't heard of it", async ({ browser }) => {
  const { host, guests } = await openEmptyWith(browser, ["Ana", "Bo"]);
  const [ana, bo] = guests as [Page, Page];
  await host.evaluate(() => {
    const { send } = RTCDataChannel.prototype;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      if (!String(data).startsWith('{"t":"deputy"')) {
        send.call(this, data);
      }
    };
  });
  await press(host, "Remove Bo");
  await expect(bo.getByRole("status")).toHaveText("The host removed you from the room.");
  await makeHost(host, "Ana");
  await expect(role(ana)).toHaveText("Ana Host");
  await expect(names(ana)).toHaveCount(2, { timeout: 20_000 }); // Hana is still known
  await press(bo, "Ask again");
  await expect(requestFrom(ana, "Bo")).toBeVisible();
});

test("a changed link doesn't get into a room someone was in, and doesn't spoil the real one", async ({ browser }) => {
  const { guests, link } = await openEmptyWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await ana.goto("about:blank");
  await ana.goto(link.replace(/#.{4}/, "#AAAA"));
  await expect(ana.getByRole("alert")).toContainText("This link has been changed");
  await expect(ana.getByRole("textbox")).toHaveCount(0);
  await ana.goto("about:blank");
  await ana.goto(link);
  await expect(ana.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("a room doesn't end without the server, and says so", async ({ browser }) => {
  let isBlocked = false;
  const routes: WebSocketRoute[] = [];
  const host = await openPage(browser, "host", (page) =>
    page.routeWebSocket(/\/api\/rooms\//, (route) => {
      if (isBlocked) {
        void route.close();
      } else {
        routes.push(route);
        route.connectToServer();
      }
    }),
  );
  await openEmpty(host);
  isBlocked = true;
  await Promise.all(routes.map((route) => route.close()));
  const end = async () => {
    await press(host, "End room");
    await press(host, "End it");
  };
  await end();
  await expect(host.getByRole("status")).toContainText("The room hasn't ended");
  isBlocked = false;
  await expect(async () => {
    await end();
    await expect(host.getByRole("status")).toHaveText("You ended the room.", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
});
