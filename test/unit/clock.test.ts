import { describe, expect, it } from "vitest";
import type { RoomState } from "../../shared/control";
import { HostClock, positionAt } from "../../src/room/clock";

const paused: RoomState = {
  rev: 1,
  filmId: "f",
  wantPlaying: false,
  waitingFor: [],
  running: false,
  position: 10,
  hostTime: 1000,
};
const running = { ...paused, running: true };

describe("positionAt", () => {
  it("advances only while running", () => {
    expect(positionAt(running, 3500, 100)).toBe(12.5);
    expect(positionAt(paused, 3500, 100)).toBe(10);
  });

  it("stays within the film", () => {
    expect(positionAt(running, 1_000_000, 100)).toBe(100);
  });
});

describe("HostClock", () => {
  it("trusts the fastest of the last five pings", () => {
    const clock = new HostClock();
    clock.addPing(0, 5010, 20); // offset 5000, the best
    clock.addPing(100, 5400, 500); // slow, and wrong
    expect(clock.hostNow(1000)).toBe(6000);
    for (let i = 0; i < 5; i++) {
      clock.addPing(1000, 7050, 1100); // offset 6000
    }
    expect(clock.hostNow(1000)).toBe(7000);
  });
});
