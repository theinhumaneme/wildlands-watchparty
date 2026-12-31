import { beforeEach, describe, expect, it, vi } from "vitest";
import { Authority } from "../../src/room/authority";

let now: number;
let changed: ReturnType<typeof vi.fn<() => void>>;
let room: Authority;

beforeEach(() => {
  now = 1000;
  changed = vi.fn<() => void>();
  room = new Authority("film", 100, 0, () => now, changed);
});

/** Everyone's film has loaded, and it's playing. */
const playWith = (...ids: string[]) => {
  ids.forEach((id) => room.report(id, "ready"));
  room.act({ kind: "play" });
};

describe("actions", () => {
  it("keep the position when pausing, and move it when seeking", () => {
    playWith("host");
    now += 2000;
    room.act({ kind: "pause" });
    expect(room.state).toMatchObject({ wantPlaying: false, running: false, position: 2, hostTime: 3000 });
    room.act({ kind: "seek", position: 50 });
    expect(room.state).toMatchObject({ wantPlaying: false, running: false, position: 50 });
  });

  it("don't start or stop the film by seeking, and stay within it", () => {
    playWith("host");
    room.act({ kind: "seek", position: 500 });
    expect(room.state).toMatchObject({ wantPlaying: true, running: true, position: 100 });
    room.act({ kind: "seek", position: -5 });
    expect(room.state).toMatchObject({ wantPlaying: true, position: 0 });
  });

  it("apply in the order they arrive, each with a higher number", () => {
    playWith("host");
    const { rev } = room.state;
    room.act({ kind: "pause" });
    room.act({ kind: "play" });
    room.act({ kind: "seek", position: 30 });
    room.act({ kind: "seek", position: 40 });
    expect(room.state).toMatchObject({ rev: rev + 4, wantPlaying: true, position: 40 });
    expect(changed).toHaveBeenCalledTimes(rev + 4);
  });
});

describe("waiting", () => {
  it("holds the film while someone loads, and goes on from the same place", () => {
    playWith("host", "sam");
    now += 5000;
    room.report("sam", "loading");
    expect(room.state).toMatchObject({ waitingFor: ["sam"], wantPlaying: true, running: false, position: 5 });
    now += 60_000;
    room.report("sam", "ready");
    expect(room.state).toMatchObject({ waitingFor: [], running: true, position: 5, hostTime: now });
  });

  it("waits until everyone is ready, the host too", () => {
    playWith("host", "sam");
    room.report("sam", "loading");
    room.report("host", "loading");
    room.report("sam", "ready");
    expect(room.state).toMatchObject({ waitingFor: ["host"], running: false });
  });

  it("keeps the pause if someone paused while waiting", () => {
    playWith("host", "sam");
    room.report("sam", "loading");
    room.act({ kind: "pause" });
    room.report("sam", "ready");
    expect(room.state.running).toBe(false);
  });

  it("isn't held up by someone who joins late until they've been ready once", () => {
    playWith("host");
    room.report("late", "loading");
    expect(room.state.running).toBe(true);
    room.report("late", "ready");
    room.report("late", "loading");
    expect(room.state).toMatchObject({ waitingFor: ["late"], running: false });
  });

  it("goes on without those loading when told to, until they're ready again", () => {
    playWith("host", "sam", "bo");
    room.report("sam", "loading");
    room.keepPlaying();
    expect(room.state).toMatchObject({ waitingFor: [], running: true });
    room.report("sam", "loading");
    expect(room.state.running).toBe(true);
    room.report("bo", "loading"); // Only those who were loading are passed over
    expect(room.state.waitingFor).toEqual(["bo"]);
    room.report("bo", "ready");
    room.report("sam", "ready");
    room.report("sam", "loading");
    expect(room.state.waitingFor).toEqual(["sam"]);
  });

  it("never waits for someone who is away, or on their way back", () => {
    playWith("host", "sam");
    room.report("sam", "loading");
    room.report("sam", "away");
    expect(room.state.running).toBe(true);
    room.report("sam", "loading");
    expect(room.state.running).toBe(true);
  });

  it("stops waiting for someone who leaves", () => {
    playWith("host", "sam");
    room.report("sam", "loading");
    room.leave("sam");
    expect(room.state).toMatchObject({ waitingFor: [], running: true });
  });
});

it("starts another film paused at the beginning, with nobody ready", () => {
  playWith("host", "sam");
  now += 5000;
  room.changeFilm("next", 200);
  expect(room.state).toMatchObject({ filmId: "next", wantPlaying: false, running: false, position: 0, waitingFor: [] });
  expect(room.statusOf("sam")).toBe("loading");
});
