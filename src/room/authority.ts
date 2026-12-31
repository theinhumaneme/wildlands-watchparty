import type { Action, MemberStatus, RoomState } from "../../shared/control";
import { clamp, positionAt } from "./clock";

interface Presence {
  status: MemberStatus;
  /**
   * Whether the film waits for this person while they load. Starts when they are ready, so someone who joins late,
   * returns from being away, or is being passed over by "keep playing" can't hold it up until then.
   */
  counts: boolean;
}

/** Decides where the room is in the film. Runs only in the host's browser. */
export class Authority {
  state: RoomState;
  private readonly people = new Map<string, Presence>();

  constructor(
    filmId: string,
    private duration: number,
    position: number,
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {
    this.state = {
      rev: 0,
      filmId,
      wantPlaying: false,
      waitingFor: [],
      running: false,
      position: clamp(position, duration),
      hostTime: now(),
    };
  }

  get position(): number {
    return positionAt(this.state, this.now(), this.duration);
  }

  statusOf(id: string): MemberStatus {
    return this.people.get(id)?.status ?? "loading";
  }

  act(action: Action): void {
    this.update(action.kind === "seek" ? { position: action.position } : { wantPlaying: action.kind === "play" });
  }

  report(id: string, status: MemberStatus): void {
    const counts = status === "ready" || (status === "loading" && (this.people.get(id)?.counts ?? false));
    this.people.set(id, { status, counts });
    this.checkWaiting();
  }

  /** Goes on without the people who are loading, until they are ready again. */
  keepPlaying(): void {
    for (const id of this.state.waitingFor) {
      this.people.get(id)!.counts = false;
    }
    this.checkWaiting();
  }

  /** Forgets someone who left or lost their connection. */
  leave(id: string): void {
    this.people.delete(id);
    this.checkWaiting();
  }

  /** Starts another film, paused at the beginning. */
  changeFilm(filmId: string, duration: number): void {
    this.people.clear();
    this.duration = duration;
    this.state = { ...this.state, filmId };
    this.update({ wantPlaying: false, position: 0 });
  }

  private waitingFor(): string[] {
    return [...this.people].flatMap(([id, { status, counts }]) => (counts && status === "loading" ? [id] : []));
  }

  private checkWaiting(): void {
    if (this.waitingFor().join() !== this.state.waitingFor.join()) {
      this.update({});
    }
  }

  private update({ wantPlaying = this.state.wantPlaying, position = this.position }): void {
    const waitingFor = this.waitingFor();
    this.state = {
      rev: this.state.rev + 1,
      filmId: this.state.filmId,
      wantPlaying,
      waitingFor,
      running: wantPlaying && waitingFor.length === 0,
      position: clamp(position, this.duration),
      hostTime: this.now(),
    };
    this.changed();
  }
}
