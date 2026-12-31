import type { Action, Film, Notice, Person } from "../../shared/control";
import type { EntryState } from "../room/entry";

/** What the screens show. */
export interface Status {
  /** Anything worth telling the person that the rest doesn't say. */
  message?: string;
  error?: boolean;
  film?: Film;
  duration?: number;
  /** Whether people want the film to play. It still stands still while `waitingFor` anyone. */
  wantPlaying?: boolean;
  waitingFor?: string[];
  /** The last thing someone did. */
  notice?: Notice;
  convertedAudio?: string | null;
  /** Guests only: how far they've got into the room. */
  entry?: EntryState | { at: "not-found" };
  /** Guests only: the connection to the host is gone, and the film stands still until it's back. */
  isHostGone?: boolean;
  /** Host only. */
  requests?: { key: string; name: string }[];
  /** Host only: why the room can't be used any more. */
  over?: "ended" | "replaced" | "refused";
  /** Everyone in the room, host first. */
  members?: Person[];
  /** This person's own ID in `members`. */
  you?: string;
}

export type OnStatus = (change: Partial<Status>) => void;

export interface Session {
  act: (action: Action) => void;
  /** Go on without the people who are loading. */
  keepPlaying: () => void;
  /** Start playback from a click, which browsers require before they allow sound. */
  resume: () => void;
  close: () => void;
}

export interface HostSession extends Session {
  link: string;
  letIn: (key: string) => void;
  turnAway: (key: string) => void;
  remove: (memberId: string) => void;
  changeFilm: (file: File) => Promise<void>;
  /** Ends the room for everyone. */
  end: () => Promise<void>;
}

export interface GuestSession extends Session {
  /** Ask to join again after being turned away, removed or told it's full. */
  askAgain: () => void;
}

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
