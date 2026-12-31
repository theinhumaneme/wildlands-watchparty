import { firefox, expect, type Browser, type Page } from "@playwright/test";
import { askToJoin, expectInRoom, letIn, openFilm, openPage } from "./room";

export type Controlled = { film: { isStuck: boolean; held: (() => void)[] }; hidden: boolean };

/** Lets a test stop the film from arriving, and hide the page. */
export const control = (page: Page) =>
  page.addInitScript(() => {
    const store = window as unknown as Controlled;
    store.film = { isStuck: false, held: [] };
    store.hidden = false;
    const { send } = RTCDataChannel.prototype;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      const go = () => this.readyState === "open" && send.call(this, data);
      if (this.label === "film" && store.film.isStuck) {
        store.film.held.push(go);
      } else {
        go();
      }
    };
    Object.defineProperty(document, "hidden", { get: () => store.hidden });
  });

export const stopFilm = (page: Page) =>
  page.evaluate(() => void ((window as unknown as Controlled).film.isStuck = true));
export const resumeFilm = (page: Page) =>
  page.evaluate(() => {
    const { film } = window as unknown as Controlled;
    film.isStuck = false;
    film.held.splice(0).forEach((go) => go());
  });

export async function openRoomWith(browser: Browser, names: string[], file = "h264-aac.mkv") {
  const host = await openPage(browser, "host", control);
  host.on("dialog", (dialog) => void dialog.accept()); // Leave the page when asked
  const link = await openFilm(host, file);
  const guests: Page[] = [];
  for (const name of names) {
    const guest = await openPage(browser, name, control);
    await askToJoin(guest, link, name);
    await letIn(host, name);
    await expectInRoom(guest);
    guests.push(guest);
  }
  for (const name of names) {
    await expect(person(host, name)).not.toContainText("loading");
  }
  // Until the film has been revealed, nothing can be clicked
  await Promise.all(
    [host, ...guests].map((page) =>
      page.evaluate(
        () => (document as { activeViewTransition?: ViewTransition | null }).activeViewTransition?.finished,
      ),
    ),
  );
  return { host, guests, link };
}

export const person = (page: Page, name: string) =>
  page
    .getByRole("region", { name: "In the room" })
    .getByRole("listitem")
    .filter({ has: page.locator("bdi").getByText(name, { exact: true }) });
export const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

/** Firefox next to the browser that the tests run in. */
export const openFirefox = () =>
  firefox.launch({
    channel: undefined, // These two are Chrome's in this project
    args: [],
    // Lets it connect to another browser on this computer, also past a VPN
    firefoxUserPrefs: {
      "media.autoplay.default": 0,
      "media.peerconnection.ice.loopback": true,
      "media.peerconnection.ice.obfuscate_host_addresses": false,
    },
  });
