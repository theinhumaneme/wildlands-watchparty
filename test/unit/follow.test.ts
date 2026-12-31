import { describe, expect, it, vi } from "vitest";
import type { RoomState } from "../../shared/control";
import { follow } from "../../src/room/follow";

function fakeVideo(currentTime: number, bufferedUntil: number) {
  return {
    currentTime,
    paused: true,
    seeking: false,
    readyState: 4,
    playbackRate: 1,
    play: vi.fn(async () => undefined),
    pause: vi.fn(),
    buffered: { length: 1, start: () => 0, end: () => bufferedUntil },
  };
}
const state: RoomState = { rev: 1, filmId: "f", running: true, position: 20, hostTime: 0 };

describe("follow", () => {
  it("jumps for a new action even if that part isn't loaded", () => {
    const video = fakeVideo(0, 10);
    follow(video, state, 0, 100);
    expect(video.currentTime).toBe(20);
    expect(video.play).toHaveBeenCalled();
  });

  it("between actions, catches up only to film it already has", () => {
    const video = fakeVideo(20, 25);
    follow(video, state, 0, 100);
    follow(video, state, 8000, 100);
    expect(video.currentTime).toBe(20);
    follow(video, state, 3000, 100);
    expect(video.currentTime).toBe(23);
  });

  it("pauses at the exact position", () => {
    const video = { ...fakeVideo(20.5, 30), paused: false };
    follow(video, { ...state, running: false }, 0, 100);
    expect(video.currentTime).toBe(20);
    expect(video.pause).toHaveBeenCalled();
  });
});
