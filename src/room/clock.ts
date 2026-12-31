import type { RoomState } from "../../shared/control";

export function positionAt(state: RoomState, hostNow: number, duration: number): number {
  const elapsed = state.running ? (hostNow - state.hostTime) / 1000 : 0;
  return clamp(state.position + elapsed, duration);
}

export const clamp = (position: number, duration: number) => Math.min(Math.max(position, 0), duration);

/** Estimates the host's clock from pings, trusting the fastest of the last five. */
export class HostClock {
  private samples: { roundTrip: number; offset: number }[] = [];

  addPing(sentAt: number, hostTime: number, receivedAt: number): void {
    const roundTrip = receivedAt - sentAt;
    this.samples = [...this.samples.slice(-4), { roundTrip, offset: hostTime - (sentAt + roundTrip / 2) }];
  }

  /** The shortest time there and back lately, in milliseconds. */
  get roundTrip(): number {
    return Math.min(...this.samples.map(({ roundTrip }) => roundTrip));
  }

  /** Whether it can be used yet. */
  get isSet(): boolean {
    return this.samples.length > 0;
  }

  /** The host's time at our time `now`. */
  hostNow(now: number): number {
    const [best] = this.samples.toSorted((a, b) => a.roundTrip - b.roundTrip);
    return now + (best?.offset ?? 0);
  }
}
