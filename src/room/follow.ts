import {
  DRIFT_IGNORE,
  DRIFT_JUMP,
  DRIFT_PAUSED,
  DRIFT_SPEED,
  RESUME_BUFFER,
  STALL_DELAY,
} from "../../shared/constants";
import type { MemberStatus, RoomState } from "../../shared/control";
import { positionAt } from "./clock";

type Playable = Pick<
  HTMLVideoElement,
  | "currentTime"
  | "paused"
  | "ended"
  | "seeking"
  | "readyState"
  | "playbackRate"
  | "play"
  | "pause"
  | "buffered"
  | "duration"
>;

/** How often to call `tick`, in milliseconds. */
export const FOLLOW_INTERVAL = 250;

const HAVE_FUTURE_DATA = 3;
/** Once speed is being adjusted, go on until this close, in seconds, so that it doesn't keep switching. */
const SETTLED = 0.02;
/** Buffered ranges and film lengths can be off by about this much, in seconds. */
const TOLERANCE = 0.1;

/** Keeps a video in line with the room, and reports whether this person is keeping up. */
export class Follower {
  status: MemberStatus = "loading";
  /** Seconds from the room's position. Positive means in front of it. */
  distance = 0;
  private lastState?: RoomState;
  private lastTime = -1;
  private movedAt = 0;
  private stalledAt: number | null = null;

  constructor(
    private readonly video: Playable,
    private readonly onStatus: (status: MemberStatus) => void,
  ) {}

  /** Call when the video starts on another film. */
  reset(): void {
    this.status = "loading";
    this.lastState = undefined;
    this.stalledAt = null;
  }

  /** `now` is this computer's clock, and `hostNow` the host's at the same moment. */
  tick(state: RoomState, now: number, hostNow: number, duration: number, isHidden: boolean): void {
    const target = positionAt(state, hostNow, duration);
    this.distance = this.video.currentTime - target;
    const status = this.check(state, target, now, isHidden);
    this.follow(state, target, duration);
    this.lastState = state;
    this.lastTime = this.video.currentTime; // After any jump, so that jumping doesn't look like playing
    if (status !== this.status) {
      this.status = status;
      this.onStatus(status);
    }
  }

  private check(state: RoomState, target: number, now: number, isHidden: boolean): MemberStatus {
    const { video } = this;
    const isAtEnd = video.ended || video.currentTime >= video.duration - TOLERANCE;
    const isStalled = !isAtEnd && !this.canPlay();
    this.stalledAt = isStalled ? (this.stalledAt ?? now) : null;
    const hasMoved = video.currentTime !== this.lastTime;
    if (hasMoved || isAtEnd || !state.running || !this.lastState?.running) {
      this.movedAt = now;
    }

    const isStuck = this.stalledAt !== null && now - this.stalledAt >= STALL_DELAY;
    if (isHidden && (isStuck || now - this.movedAt >= STALL_DELAY || (this.status === "away" && !hasMoved))) {
      return "away";
    }
    if (this.status === "ready") {
      return isStuck ? "loading" : "ready";
    }
    const isInPlace = Math.abs(target - video.currentTime) <= DRIFT_JUMP;
    return !isStalled && isInPlace && (isAtEnd || this.hasEnough()) ? "ready" : "loading";
  }

  /**
   * How far from the room's position is fine right after a new state, in seconds. Jumping makes slow computers decode
   * many seconds of film again, and Firefox load it again, so nobody jumps only because the film has stopped. What's
   * left is made up for by the speed once it goes on.
   */
  private tolerance(state: RoomState): number {
    const isMoved = !this.lastState || (!this.lastState.running && this.lastState.position !== state.position);
    return state.running || (state.wantPlaying && !isMoved) ? DRIFT_JUMP : isMoved ? 0.01 : DRIFT_PAUSED;
  }

  /**
   * A new state always applies. After that, a video that has fallen far behind jumps to film it already has, or if it
   * is loading well, further. Jumping before then would make it load again and fall behind again.
   */
  private follow(state: RoomState, target: number, duration: number): void {
    const { video } = this;
    const ahead = target - video.currentTime;
    const distance = Math.abs(ahead);
    const canJump = this.canPlay() && (this.loadedUntil(target) > target || this.hasEnough());

    if (state !== this.lastState ? distance > this.tolerance(state) : distance > DRIFT_JUMP && canJump) {
      video.currentTime = target;
      this.setSpeed(1);
    } else {
      const limit = video.playbackRate === 1 ? DRIFT_IGNORE : SETTLED;
      const change = Math.max(-DRIFT_SPEED, Math.min(DRIFT_SPEED, ahead / 4));
      this.setSpeed(state.running && distance > limit && distance <= DRIFT_JUMP ? 1 + change : 1);
    }

    if (state.running && video.paused && target < duration) {
      video.play().catch(() => undefined); // Without a click first, the browser may refuse. The next click retries.
    } else if (!state.running && !video.paused) {
      video.pause();
    }
  }

  private setSpeed(speed: number): void {
    if (this.video.playbackRate !== speed) {
      this.video.playbackRate = speed;
    }
  }

  /** Seconds of film loaded ahead. */
  get ahead(): number {
    return this.loadedUntil(this.video.currentTime) - this.video.currentTime;
  }

  private canPlay(): boolean {
    return !this.video.seeking && this.video.readyState >= HAVE_FUTURE_DATA;
  }

  private hasEnough(): boolean {
    const { currentTime, duration } = this.video;
    return this.ahead >= RESUME_BUFFER || this.loadedUntil(currentTime) >= duration - TOLERANCE;
  }

  /** The end of the loaded film around `time`, or `time` itself if nothing is loaded there. */
  private loadedUntil(time: number): number {
    const { buffered } = this.video;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) - TOLERANCE <= time && time < buffered.end(i)) {
        return buffered.end(i);
      }
    }
    return time;
  }
}
