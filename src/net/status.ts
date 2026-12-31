import type { Action, Film, Person } from "../../shared/control";
import type { EntryState } from "../room/entry";

/** What the screens show. */
export interface Status {
  /** Anything worth telling the person that the rest doesn't say. */
  message?: string;
  error?: boolean;
  film?: Film;
  duration?: number;
  running?: boolean;
  convertedAudio?: string | null;
  /** Guests only: how far they've got into the room. */
  entry?: EntryState | { at: "not-found" };
  /** Host only. */
  requests?: { key: string; name: string }[];
  /** Everyone in the room, host first. */
  members?: Person[];
  /** This person's own ID in `members`. */
  you?: string;
}

export type OnStatus = (change: Partial<Status>) => void;

export interface Session {
  act: (action: Action) => void;
  /** Start playback from a click, which browsers require before they allow sound. */
  resume: () => void;
  close: () => void;
}

export interface HostSession extends Session {
  link: string;
  letIn: (key: string) => void;
  turnAway: (key: string) => void;
  remove: (memberId: string) => void;
}

export interface GuestSession extends Session {
  /** Ask to join again after being turned away, removed or told it's full. */
  askAgain: () => void;
}

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
