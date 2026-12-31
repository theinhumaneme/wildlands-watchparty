import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberStatus, RoomState } from "../../shared/control";
import { Follower } from "../../src/room/follow";

const DURATION = 100;

function fakeVideo() {
  return {
    currentTime: 0,
    paused: true,
    ended: false,
    seeking: false,
    readyState: 4,
    playbackRate: 1,
    duration: DURATION,
    loaded: [0, 30] as [number, number],
    play: vi.fn(async function (this: { paused: boolean }) {
      this.paused = false;
    }),
    pause: vi.fn(function (this: { paused: boolean }) {
      this.paused = true;
    }),
    get buffered() {
      const [start, end] = this.loaded;
      return { length: 1, start: () => start, end: () => end };
    },
  };
}

let video: ReturnType<typeof fakeVideo>;
let follower: Follower;
let reports: MemberStatus[];
let now: number;
let isHidden: boolean;
let state: RoomState;

const setState = (change: Partial<RoomState>) => {
  state = { ...state, rev: state.rev + 1, hostTime: now, ...change };
};
const tick = () => follower.tick(state, now, now, DURATION, isHidden);
/** Lets time pass in steps of 250 ms. The video plays if it's `moving`. */
const pass = (ms: number, moving: boolean) => {
  for (let i = 0; i < ms / 250; i++) {
    now += 250;
    if (moving) {
      video.currentTime += 0.25 * video.playbackRate;
    }
    tick();
  }
};

beforeEach(() => {
  video = fakeVideo();
  reports = [];
  follower = new Follower(video, (status) => reports.push(status));
  now = 0;
  isHidden = false;
  state = { rev: 1, filmId: "f", wantPlaying: true, waitingFor: [], running: true, position: 0, hostTime: 0 };
});

describe("following", () => {
  it("jumps for a new state even if that part isn't loaded", () => {
    setState({ position: 60 });
    tick();
    expect(video.currentTime).toBe(60);
    expect(video.play).toHaveBeenCalled();
  });

  it("does nothing within 80 ms, and changes speed by at most 5% up to a second", () => {
    tick();
    video.currentTime = -0.07;
    tick();
    expect(video.playbackRate).toBe(1);
    video.currentTime = -0.12;
    tick();
    expect(video.playbackRate).toBeCloseTo(1.03);
    video.currentTime = -0.9;
    tick();
    expect(video.playbackRate).toBe(1.05);
    video.currentTime = 0.9;
    tick();
    expect(video.playbackRate).toBe(0.95);
  });

  it("gets back in line by changing speed, then plays normally", () => {
    tick();
    video.currentTime = -0.5;
    pass(20_000, true);
    expect(Math.abs(video.currentTime - 20)).toBeLessThan(0.03);
    expect(video.playbackRate).toBe(1);
  });

  it("jumps ahead when far behind, but only once enough is loaded", () => {
    tick();
    video.loaded = [0, 3];
    now = 20_000;
    tick();
    expect(video.currentTime).toBe(0); // Jumping now would start loading all over again
    video.loaded = [0, 6];
    tick();
    expect(video.currentTime).toBe(20);
  });

  it("pauses where it is when that's close, because jumping can take long", () => {
    tick();
    video.currentTime = 20.2;
    setState({ wantPlaying: false, running: false, position: 20 });
    tick();
    expect(video.pause).toHaveBeenCalled();
    expect(video.currentTime).toBe(20.2);
    setState({ position: 20.1 }); // Someone moved it there
    tick();
    expect(video.currentTime).toBe(20.1);
    setState({ wantPlaying: true, running: true });
    tick();
    video.currentTime = 20.5;
    setState({ wantPlaying: false, running: false, position: 20.1 });
    tick();
    expect(video.currentTime).toBe(20.1);
  });

  it("jumps even less while the film only waits for someone", () => {
    tick();
    video.currentTime = 19.2;
    setState({ running: false, position: 20 });
    tick();
    expect(video.currentTime).toBe(19.2);
    expect(follower.status).toBe("ready");
  });
});

describe("status", () => {
  it("is ready with 5 seconds loaded, or everything up to the end", () => {
    setState({ running: false });
    video.loaded = [0, 4.9];
    tick();
    expect(follower.status).toBe("loading");
    video.loaded = [0, 5];
    tick();
    expect(follower.status).toBe("ready");

    follower.reset();
    setState({ running: false, position: 97 });
    video.loaded = [90, 100];
    tick();
    tick();
    expect(follower.status).toBe("ready");
  });

  it("isn't ready while far from the room", () => {
    video.loaded = [0, 4];
    now = 50_000;
    tick(); // The first state always applies
    expect(video.currentTime).toBe(50);
    expect(follower.status).toBe("loading");
  });

  it("reports a stall only when it lasts 900 ms", () => {
    tick();
    pass(1000, true);
    video.readyState = 2;
    pass(750, false);
    video.readyState = 4;
    pass(250, true);
    expect(reports).toEqual(["ready"]);
    video.readyState = 2;
    pass(1250, false);
    expect(reports).toEqual(["ready", "loading"]);
    video.readyState = 4;
    pass(500, true); // It first catches up
    expect(reports).toEqual(["ready", "loading", "ready"]);
  });

  it("doesn't take the end of the film for a stall", () => {
    setState({ position: 99 });
    video.loaded = [90, 100];
    video.currentTime = 99;
    tick();
    pass(1000, true);
    video.readyState = 2;
    video.ended = true;
    pass(2000, false);
    expect(reports).toEqual(["ready"]);
  });

  it("is away when hidden and stopped, not when hidden and playing or paused for everyone", () => {
    tick();
    pass(500, true);
    isHidden = true;
    pass(3000, true);
    expect(follower.status).toBe("ready");
    setState({ running: false, position: video.currentTime });
    pass(3000, false);
    expect(follower.status).toBe("ready");
    setState({ running: true, position: video.currentTime });
    pass(1250, false);
    expect(follower.status).toBe("away");
    pass(30_000, false); // Also not after jumping to keep up
    expect(follower.status).toBe("away");

    isHidden = false;
    video.loaded = [0, 100];
    pass(1000, true);
    expect(follower.status).toBe("ready");
    expect(reports).toEqual(["ready", "away", "loading", "ready"]);
  });

  it("stays ready when the browser is waiting for a click before playing", () => {
    tick();
    pass(5000, false);
    expect(follower.status).toBe("ready");
  });
});
