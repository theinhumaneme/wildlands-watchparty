import type { Action, RoomState } from "../../shared/control";

export function positionAt(state: RoomState, hostNow: number, duration: number): number {
  const elapsed = state.running ? (hostNow - state.hostTime) / 1000 : 0;
  return clamp(state.position + elapsed, duration);
}

export function applyAction(state: RoomState, action: Action, hostNow: number, duration: number): RoomState {
  const position =
    action.kind === "seek" ? clamp(action.position, duration) : positionAt(state, hostNow, duration);
  const running = action.kind === "seek" ? state.running : action.kind === "play";
  return { ...state, rev: state.rev + 1, running, position, hostTime: hostNow };
}

const clamp = (position: number, duration: number) => Math.min(Math.max(position, 0), duration);

/** Estimates the host's clock from pings, trusting the fastest of the last five. */
export class HostClock {
  private samples: { roundTrip: number; offset: number }[] = [];

  addPing(sentAt: number, hostTime: number, receivedAt: number): void {
    const roundTrip = receivedAt - sentAt;
    this.samples = [...this.samples.slice(-4), { roundTrip, offset: hostTime - (sentAt + roundTrip / 2) }];
  }

  /** The host's time at our time `now`. */
  hostNow(now: number): number {
    const [best] = this.samples.toSorted((a, b) => a.roundTrip - b.roundTrip);
    return now + (best?.offset ?? 0);
  }
}
