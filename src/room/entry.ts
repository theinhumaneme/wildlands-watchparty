import { randomId } from "../../shared/bytes";
import { DENIED_WAIT } from "../../shared/constants";
import type { Decision, JoinRequest } from "../../shared/entry";

export type EntryState =
  | { at: "waiting" }
  | { at: "approved" }
  | { at: "denied"; retryAt: number }
  | { at: "full" }
  | { at: "removed" }
  | { at: "replaced" };

/** A guest's side of getting into the room. */
export class Entry {
  state: EntryState = { at: "waiting" };
  private request?: JoinRequest;

  constructor(
    private readonly name: string,
    private readonly now: () => number,
  ) {}

  /** A new request, or null if it isn't time to ask. */
  ask(): JoinRequest | null {
    if (this.state.at === "denied" && this.now() < this.state.retryAt) {
      return null;
    }
    this.state = { at: "waiting" };
    this.request = { kind: "join", name: this.name, nonce: randomId(16) };
    return this.request;
  }

  /** The request that hasn't been answered. The host ignores it for a while after turning us away, so it's repeated. */
  get unanswered(): JoinRequest | undefined {
    return this.state.at === "waiting" ? this.request : undefined;
  }

  /** Whether to ask again by itself when the host or the server comes back. */
  get asksAgain(): boolean {
    return this.state.at === "waiting" || this.state.at === "approved";
  }

  /** Returns whether this answers our latest request. */
  decide({ nonce, result }: Decision): boolean {
    if (this.state.at !== "waiting" || nonce !== this.request?.nonce) {
      return false;
    }
    this.request = undefined;
    this.state = result === "denied" ? { at: "denied", retryAt: this.now() + DENIED_WAIT } : { at: result };
    return true;
  }

  close(reason: "removed" | "replaced"): void {
    this.state = { at: reason };
  }
}
