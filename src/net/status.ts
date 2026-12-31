import type { Action, ChatMessage, Film, Notice, Person, Stats } from "../../shared/control";
import type { Choice, OwnTuning, Tracks } from "../../shared/tracks";
import type { SavedRoom } from "../crypto/store";
import type { FilmReport } from "../media/check";
import type { EntryState } from "../room/entry";
import type { SubtitleLines } from "../room/lines";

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
  tracks?: Tracks;
  /** The audio track that's playing, which may differ from the chosen one if this browser can't play that. */
  audioPlaying?: number | null;
  /** Guests only: their own settings. */
  audioChoice?: Choice;
  subtitleChoice?: Choice;
  ownTuning?: OwnTuning;
  /** How much of the film has been searched for subtitles, from 0 to 1. */
  scanned?: number;
  chat?: readonly ChatMessage[];
  /** Everyone's stats, and what the host sends in total, in bytes per second. */
  stats?: { people: (Stats & { id: string })[]; upload: number };
  /** Guests only: how far they've got into the room. */
  entry?: EntryState | { at: "not-found" };
  /** Guests only: the connection to the host is gone, and the film stands still until it's back. */
  isHostGone?: boolean;
  /** Guests only: whether they pass the film on, and whether they want it straight from the host. */
  sharing?: { canHelp: boolean; wantsHost: boolean };
  /** Host only. */
  requests?: { key: string; name: string }[];
  /** Host only: why the room can't be used any more. */
  over?: "ended" | "replaced";
  /** Host only: what was playing before a refresh or under the last host, while there's no film. */
  lastFilm?: { name: string; position: number } | undefined;
  /** Host only: what's in the film. */
  report?: FilmReport | undefined;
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
  /** For the host, this changes what everyone gets who hasn't chosen for themselves. */
  chooseAudio: (choice: Choice) => void;
  chooseSubtitles: (choice: Choice) => void;
  /** Changes these settings and leaves the others. For guests, `undefined` goes back to the host's. */
  tune: (change: OwnTuning) => void;
  lines: () => SubtitleLines;
  say: (text: string) => void;
  close: () => void;
}

/** Goes into a room as its host or a member, whichever it says. Also used to change from one to the other. */
export type EnterRoom = (room: SavedRoom) => void;

export interface HostSession extends Session {
  isHost: true;
  link: string;
  letIn: (key: string) => void;
  turnAway: (key: string) => void;
  remove: (memberId: string) => void;
  /** Hands the room over. The film stops, because it comes from this computer. */
  makeHost: (memberId: string) => void;
  pickFilm: (file: File) => void;
  /** Adds a subtitle file and shows it. */
  addSubtitles: (file: File) => void;
  /** Ends the room for everyone. */
  end: () => Promise<void>;
}

export interface GuestSession extends Session {
  isHost: false;
  /** Changes whether this guest passes the film on, or gets it straight from the host. */
  share: (change: Partial<NonNullable<Status["sharing"]>>) => void;
  /** Ask to join again after being turned away, removed or told it's full. */
  askAgain: () => void;
}

export type RoomSession = HostSession | GuestSession;

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
