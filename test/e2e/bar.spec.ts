import { expect, test, type Page } from "@playwright/test";
import { openRoomWith, press } from "./people";
import { currentTime, expectPlaying } from "./room";

const bar = (page: Page) => page.getByRole("slider", { name: "Position" });

/** Notes where the bar is on every frame. */
const watchBar = (page: Page) =>
  bar(page).evaluate((slider: HTMLInputElement) => {
    const seen: number[] = [];
    (window as unknown as { seen: number[] }).seen = seen;
    const note = () => {
      seen.push(slider.valueAsNumber);
      requestAnimationFrame(note);
    };
    note();
  });
const seenSince = (page: Page) => page.evaluate(() => (window as unknown as { seen: number[] }).seen.splice(0));

async function drag(page: Page, from: number, to: number, releaseAt = 0): Promise<void> {
  const box = (await bar(page).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, y, { steps: 8 });
  await page.mouse.move(box.x + box.width * to, y + releaseAt);
  await seenSince(page);
  await page.mouse.up();
}

for (const who of ["host", "guest"]) {
  test(`the bar stays where a ${who} lets go of it, and moves on from there`, async ({ browser }) => {
    const { host, guests } = await openRoomWith(browser, ["Ana"]);
    const page = who === "host" ? host : guests[0]!;
    await press(host, "Play");
    await expectPlaying(page);
    await watchBar(page);
    // Forwards, far backwards, and letting go well away from the bar
    for (const [from, to, releaseAt] of [
      [0.05, 0.7, 0],
      [0.7, 0.2, 0],
      [0.2, 0.5, -150],
    ] as const) {
      await drag(page, from, to, releaseAt);
      await page.waitForTimeout(2500);
      const seen = await seenSince(page);
      const target = 120 * to;
      expect(Math.min(...seen), `lowest after going to ${target}`).toBeGreaterThan(target - 2);
      expect(Math.max(...seen), `highest after going to ${target}`).toBeLessThan(target + 5);
      expect(seen.at(-1)! - seen[0]!).toBeGreaterThan(1); // It didn't get stuck
      expect(Math.abs(seen.at(-1)! - (await currentTime(page)))).toBeLessThan(0.6);
    }
  });
}

test("the bar stays put after skips, also when they are pressed quickly", async ({ browser }) => {
  const { guests } = await openRoomWith(browser, ["Ana"]);
  const [ana] = guests as [Page];
  await watchBar(ana);
  for (let i = 0; i < 3; i++) {
    await press(ana, "Skip 10 s");
  }
  await ana.waitForTimeout(1500);
  const seen = await seenSince(ana);
  expect(seen).toEqual([...seen].sort((a, b) => a - b)); // Never back
  expect(seen.at(-1)).toBeCloseTo(30, 0);
});
