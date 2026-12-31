import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LANE_OPEN, LANE_PART, LANE_SILENT, LANES_IN_ROOM, LANES_MAX } from "../../shared/constants";
import { HostFilm, Lanes } from "../../src/net/lanes";

const peers: { closed: boolean }[] = [];
vi.mock("../../src/net/peer", () => ({
  Peer: class {
    closed = false;
    pc = { createDataChannel: () => ({ readyState: "connecting" }) };
    constructor() {
      peers.push(this);
    }
    offer() {}
    close() {
      this.closed = true;
    }
  },
}));

/** The guest's end of a connection to a host who answers only while `answers` is set. */
class FakeChannel extends EventTarget {
  readyState = "open";
  ordered = false;
  asked: number[] = [];
  answers = true;

  send(text: string): void {
    const { r, start, end } = JSON.parse(text) as { r?: number; start: number; end: number };
    if (r !== undefined) {
      this.asked.push(start);
      if (this.answers) {
        const reply = new Uint8Array(8 + end - start).fill(7, 8);
        new DataView(reply.buffer).setUint32(0, r);
        new DataView(reply.buffer).setUint32(4, 1);
        setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: reply.buffer })), 50);
      }
    }
  }
}

const filmOver = (channels: FakeChannel[]) => {
  const film = new HostFilm({
    filmId: "film",
    size: 100 * LANE_PART,
    lanes: () => channels as unknown as RTCDataChannel[],
    isFar: () => true,
    areOpening: () => false,
  });
  film.changed();
  return film;
};
const never = new AbortController().signal;

beforeEach(() => {
  vi.useFakeTimers();
  peers.length = 0;
});
afterEach(() => vi.useRealTimers());

it("asks again when the only connection has gone silent", async () => {
  const channel = new FakeChannel();
  channel.answers = false;
  const part = filmOver([channel]).fetch(0, LANE_PART, never);
  await vi.advanceTimersByTimeAsync(LANE_SILENT / 2);
  expect(channel.asked).toEqual([0]);
  channel.answers = true;
  await vi.advanceTimersByTimeAsync(LANE_SILENT * 1.5);
  expect(channel.asked).toEqual([0, 0]);
  expect((await part).byteLength).toBe(LANE_PART);
});

it("stops asking a silent connection first", async () => {
  const [silent, good] = [new FakeChannel(), new FakeChannel()];
  silent.answers = false;
  const film = filmOver([silent, good]);
  for (let i = 0; i < 20; i++) {
    const part = film.fetch(i * LANE_PART, (i + 1) * LANE_PART, never);
    await vi.advanceTimersByTimeAsync(2000);
    await part;
  }
  expect(silent.asked.length).toBeLessThanOrEqual(2);
});

it("lets go of a read that waits for its turn when it isn't needed any more", async () => {
  const channel = new FakeChannel();
  channel.answers = false;
  const film = filmOver([channel]);
  void film.fetch(0, LANE_OPEN * LANE_PART, never);
  const aborted = new AbortController();
  const waiting = film.fetch(50 * LANE_PART, 51 * LANE_PART, aborted.signal);
  const result = expect(waiting).rejects.toThrow();
  aborted.abort();
  await vi.advanceTimersByTimeAsync(0);
  await result;
});

it("opens as many connections as the distance and the room need", () => {
  const lanes = new Lanes(
    [],
    () => undefined,
    () => undefined,
  );
  const open = () => peers.filter(({ closed }) => !closed).length;
  lanes.fit(1000, 1);
  expect(open()).toBe(LANES_MAX);
  lanes.fit(1000, 8);
  expect(open()).toBe(LANES_IN_ROOM / 8);
  lanes.fit(90, 8); // Not much closer, so they stay
  expect(open()).toBe(LANES_IN_ROOM / 8);
  lanes.fit(10, 8);
  expect(open()).toBe(0);
  lanes.fit(26, 1);
  lanes.fit(24, 1);
  expect(open()).toBe(4);
  lanes.close();
});
