import { DRIFT_JUMP } from "../../shared/constants";
import type { RoomState } from "../../shared/control";
import { positionAt } from "./clock";

type Playable = Pick<
  HTMLVideoElement,
  "currentTime" | "paused" | "seeking" | "readyState" | "playbackRate" | "play" | "pause" | "buffered"
>;

/** How often to check that the video is still at the room's position, in milliseconds. */
export const FOLLOW_INTERVAL = 1000;

const HAVE_FUTURE_DATA = 3;
const lastRev = new WeakMap<Playable, number>();

/**
 * Brings a video in line with the room. A new action always applies. Between actions a video that has fallen behind
 * jumps only to film it already has, since jumping further would make it load again and fall behind again.
 */
export function follow(video: Playable, state: RoomState, hostNow: number, duration: number): void {
  const target = positionAt(state, hostNow, duration);
  const isNewAction = lastRev.get(video) !== state.rev;
  const drift = Math.abs(video.currentTime - target);
  const canJump = !video.seeking && video.readyState >= HAVE_FUTURE_DATA && isBuffered(video, target);

  if (isNewAction ? drift > (state.running ? DRIFT_JUMP : 0.01) : drift > DRIFT_JUMP && canJump) {
    video.currentTime = target;
  }
  lastRev.set(video, state.rev);

  if (state.running && video.paused && target < duration) {
    video.play().catch(() => undefined); // Without a click first, the browser may refuse. The next click retries.
  } else if (!state.running && !video.paused) {
    video.pause();
  }
}

function isBuffered({ buffered }: Playable, time: number): boolean {
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= time && time < buffered.end(i)) {
      return true;
    }
  }
  return false;
}
