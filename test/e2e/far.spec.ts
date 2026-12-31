import { expect, test, type Page } from "@playwright/test";
import { FarApart } from "./far";
import { openFirefox, person } from "./people";
import { askToJoin, currentTime, expectInRoom, expectPlaying, letIn, openFilm, openPage, seekTo } from "./room";

// Like between the United States and India, on a line that loses one packet in a hundred. A single connection carries
// about 0.4 Mbps then, and this film needs more.
// With five, some get it from other guests, who are just as far away here.
for (const names of [["Ana"], ["Ana", "Ben", "Cem", "Dee", "Eli"]]) {
  test(`a film plays on the other side of the world for ${names.length}`, async ({ browser }) => {
    test.setTimeout(150_000);
    const far = new FarApart({ roundTrip: 250, loss: 0.01, speed: 200 });
    try {
      const host = await openPage(browser, "host", (page) => far.add(page, "host"));
      const link = await openFilm(host, "h264-dts.mkv");
      const guests: Page[] = [];
      for (const name of names) {
        const guest = await openPage(browser, name, (page) => far.add(page, name));
        await askToJoin(guest, link, name);
        await letIn(host, name);
        guests.push(guest);
      }
      const startedAt = Date.now();
      await Promise.all(guests.map((guest) => expectInRoom(guest)));
      for (const name of names) {
        await expect(person(host, name)).not.toContainText(/checking|loading/, { timeout: 25_000 });
      }
      console.log(
        `${names.length} far away were ready ${((Date.now() - startedAt) / 1000).toFixed(1)} s after joining`,
      );
      await host.getByRole("button", { name: "Play", exact: true }).click();
      await Promise.all(guests.map((guest) => expectPlaying(guest)));
      const position = () => Promise.all(guests.map(currentTime));
      const [before, playedFrom] = [await position(), Date.now()];
      await host.waitForTimeout(20_000);
      const [after, took] = [await position(), (Date.now() - playedFrom) / 1000];
      const played = after.map((time, i) => time - before[i]!);
      console.log(`played ${played.map((time) => time.toFixed(1)).join(", ")} of ${took.toFixed(1)} s`);
      expect(Math.min(...played)).toBeGreaterThan(took * 0.9);
    } finally {
      far.close();
    }
  });
}

// The film was only loaded up to a key frame four seconds on, which was too little to go on and enough to stop loading
test("a skip to just before a key frame doesn't keep everyone waiting", async ({ browser }) => {
  const far = new FarApart({ roundTrip: 100, loss: 0, speed: 3 });
  try {
    const host = await openPage(browser, "host", (page) => far.add(page, "host"));
    const link = await openFilm(host, "h264-gop10-ac3.mkv");
    const guest = await openPage(browser, "Ana", (page) => far.add(page, "Ana"));
    await askToJoin(guest, link, "Ana");
    await letIn(host, "Ana");
    await expectInRoom(guest);
    await expect(person(host, "Ana")).not.toContainText(/checking|loading/, { timeout: 25_000 });
    await host.getByRole("button", { name: "Play", exact: true }).click();
    await expectPlaying(guest);
    await seekTo(host, 66);
    await expect(host.getByText("Waiting for Ana")).toBeVisible();
    await expect(host.getByText("Waiting for Ana")).toBeHidden({ timeout: 15_000 });
    await expectPlaying(guest);
  } finally {
    far.close();
  }
});

test("a film plays on the other side of the world in Firefox", async ({ browser }) => {
  test.setTimeout(120_000);
  const far = new FarApart({ roundTrip: 250, loss: 0.01, speed: 50 });
  const firefoxBrowser = await openFirefox();
  try {
    const host = await openPage(browser, "host", (page) => far.add(page, "host"));
    const link = await openFilm(host, "h264-dts.mkv");
    const guest = await (await firefoxBrowser.newContext({ permissions: [] })).newPage();
    await far.add(guest, "Ana");
    await askToJoin(guest, link, "Ana");
    await letIn(host, "Ana");
    await expectInRoom(guest);
    const joinedAt = Date.now();
    await expect(person(host, "Ana")).not.toContainText(/checking|loading/, { timeout: 40_000 });
    console.log(`Firefox was ready ${((Date.now() - joinedAt) / 1000).toFixed(1)} s after joining`);
    await host.getByRole("button", { name: "Play", exact: true }).click();
    await expectPlaying(guest);
    const before = await currentTime(guest);
    await guest.waitForTimeout(15_000);
    expect((await currentTime(guest)) - before).toBeGreaterThan(13);
  } finally {
    far.close();
    await firefoxBrowser.close();
  }
});
