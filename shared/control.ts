import { CHAT_KEPT, CHAT_MAX, HEIRS_MAX, NAME_MAX, OPENING_RANGES, PRINTS_BATCH, ROOM_SIZE } from "./constants";
import { isPeerSignal, type PeerSignal } from "./entry";
import { isChain, type Mandate } from "./signaling";
import { isSubtitleLines, isTracks, type SubtitleLine, type Tracks } from "./tracks";
import { array, boolean, either, integer, literal, number, object, optional, string, type Check } from "./validate";

export interface Film {
  filmId: string;
  name: string;
  size: number;
  /** The bytes needed to open it, from and up to, so that guests can get them all at once. */
  opening?: [number, number][] | undefined;
}

/** Where the room is in the film. The host's browser is the only one that changes it. */
export interface RoomState {
  /** Goes up with every change, so an old state can be told apart from a new one. */
  rev: number;
  filmId: string;
  /** What people asked for. */
  wantPlaying: boolean;
  /** IDs of the people holding up the film while it loads for them. */
  waitingFor: string[];
  /** Whether the film is moving: wanted, and nobody is waited for. */
  running: boolean;
  /** Seconds into the film at `hostTime`. */
  position: number;
  /** The host's `performance.now()`, in milliseconds. */
  hostTime: number;
}

/** "blocked" is for someone whose browser can't play the film. */
export type MemberStatus = "checking" | "stuck" | "loading" | "ready" | "away" | "blocked";

/** Someone in the room. Names aren't unique, so everything else goes by `id`. */
export interface Person {
  id: string;
  name: string;
  status: MemberStatus;
}

/** Tells everyone who did what. */
export interface Notice {
  name: string;
  did: "play" | "pause" | "seek" | "keep-playing" | "film";
  /** Where to, for a seek. */
  position?: number;
}

export interface ChatMessage {
  id: number;
  /** The sender's name when they sent it. */
  name: string;
  text: string;
  /** When the host got it, as `Date.now()`. */
  at: number;
}

/** How things are going for one person. Null where it doesn't apply or isn't known. */
export interface Stats {
  /** Seconds of film loaded ahead. */
  ahead: number;
  /** Seconds from the room's position. Positive means in front of it. */
  distance: number;
  droppedFrames: number;
  /** Film bytes per second, over the last few seconds. */
  speed: number | null;
  isRelayed: boolean | null;
  /** The ID of whoever the film is coming from. */
  from: string | null;
  /** Film bytes per second passed on to others. */
  upload: number | null;
  /** In milliseconds. */
  roundTrip: number | null;
}

export type Action = { kind: "play" } | { kind: "pause" } | { kind: "seek"; position: number };

/** Room messages sent over the `control` data channel. */
export type ToHost =
  | { t: "ping"; sentAt: number }
  | { t: "action"; action: Action }
  /** How `film` is loading for this guest. */
  | { t: "status"; film: string; status: MemberStatus }
  | { t: "keep-playing" }
  | { t: "chat"; text: string }
  /** With how long a piece of film takes from each guest who sends some, in milliseconds. */
  | { t: "stats"; stats: Stats; paces: Pace[] }
  /** Whether this guest passes the film on, and whether they want it straight from the host. */
  | { t: "sharing"; canHelp: boolean; wantsHost: boolean }
  /** For the guest `to`, about connection number `link` between the two. */
  | { t: "peer"; to: string; link: number; signal: PeerSignal }
  /** Can't connect to this guest, or got something from them that isn't the film. */
  | { t: "apart"; id: string; isBad: boolean }
  | { t: "prints"; film: string; batch: number }
  /** About an extra connection for the film, which this guest numbered. */
  | { t: "lane"; lane: number; signal: PeerSignal }
  /** The hash of the token this guest would take over with. */
  | { t: "heir"; hash: string };

export type ToGuest =
  | { t: "pong"; sentAt: number; hostTime: number }
  /** The first message on every connection. `you` is the receiver's own ID. */
  | { t: "welcome"; members: Person[]; you: string; film: Film | null; state: RoomState | null }
  /** Everyone in the room, host first. */
  | { t: "members"; members: Person[] }
  /** The answer about an extra connection. */
  | { t: "lane"; lane: number; signal: PeerSignal }
  | { t: "film"; film: Film; state: RoomState }
  | { t: "state"; state: RoomState }
  | { t: "notice"; notice: Notice }
  | { t: "chat"; messages: ChatMessage[] }
  | { t: "tracks"; film: string; tracks: Tracks }
  /** Subtitles found so far. `scanned` is how much of the film has been searched, from 0 to 1. */
  | { t: "cues"; film: string; lines: SubtitleLine[]; scanned: number }
  /** What this guest needs to take over if the host goes: why they may, and everyone who has been let in. */
  | { t: "deputy"; chain: Mandate[]; approved: Approved[]; removed?: string[] | undefined }
  /** Whom to get the film from, best first and before the host, and who may get it from the receiver. */
  | { t: "share"; from: string[]; to: string[] }
  | { t: "peer"; from: string; link: number; signal: PeerSignal }
  /** SHA-256 of each piece in a batch, as base64url. */
  | { t: "prints"; film: string; batch: number; prints: string[] }
  /** Everyone's stats, by ID, and what the host sends in total, in bytes per second. */
  | { t: "stats"; people: (Stats & { id: string })[]; upload: number };

export interface Pace {
  id: string;
  pace: number;
}

/** Someone who doesn't have to ask to come in, longest known first. */
export interface Approved {
  key: string;
  /** The hash of the token they would take over with, if they've told. */
  heir: string | null;
}

const id = string(64, 1);
const isStatus: Check<MemberStatus> = literal("checking", "stuck", "loading", "ready", "away", "blocked");
const isName = string(NAME_MAX, 1);
const isRange: Check<[number, number]> = (value): value is [number, number] =>
  array(integer, 2)(value) && value.length === 2 && value[0]! < value[1]!;
const isFilm: Check<Film> = object({
  filmId: id,
  name: string(500),
  size: integer,
  opening: optional(array(isRange, OPENING_RANGES)),
});
const isMembers: Check<Person[]> = array(object({ id, name: isName, status: isStatus }), ROOM_SIZE);
const isState: Check<RoomState> = object({
  rev: integer,
  filmId: id,
  wantPlaying: boolean,
  waitingFor: array(id, ROOM_SIZE),
  running: boolean,
  position: number,
  hostTime: number,
});

const chatText = string(CHAT_MAX, 1);
const orNone = <T>(check: Check<T>) => either(check, literal(null));
const stats = {
  ahead: number,
  distance: number,
  droppedFrames: integer,
  speed: orNone(number),
  isRelayed: orNone(boolean),
  from: orNone(id),
  upload: orNone(number),
  roundTrip: orNone(number),
};

export const isToHost: Check<ToHost> = either(
  object({ t: literal("ping"), sentAt: number }),
  object({
    t: literal("action"),
    action: either(object({ kind: literal("play", "pause") }), object({ kind: literal("seek"), position: number })),
  }),
  object({ t: literal("status"), film: id, status: isStatus }),
  object({ t: literal("keep-playing") }),
  object({ t: literal("chat"), text: chatText }),
  object({ t: literal("stats"), stats: object(stats), paces: array(object({ id, pace: number }), ROOM_SIZE) }),
  object({ t: literal("sharing"), canHelp: boolean, wantsHost: boolean }),
  object({ t: literal("peer"), to: id, link: integer, signal: isPeerSignal }),
  object({ t: literal("apart"), id, isBad: boolean }),
  object({ t: literal("prints"), film: id, batch: integer }),
  object({ t: literal("lane"), lane: integer, signal: isPeerSignal }),
  object({ t: literal("heir"), hash: string(43, 43) }),
) as Check<ToHost>;

export const isToGuest: Check<ToGuest> = either(
  object({ t: literal("pong"), sentAt: number, hostTime: number }),
  object({ t: literal("welcome"), members: isMembers, you: id, film: orNone(isFilm), state: orNone(isState) }),
  object({ t: literal("members"), members: isMembers }),
  object({ t: literal("lane"), lane: integer, signal: isPeerSignal }),
  object({ t: literal("film"), film: isFilm, state: isState }),
  object({ t: literal("state"), state: isState }),
  object({
    t: literal("notice"),
    notice: object({
      name: isName,
      did: literal("play", "pause", "seek", "keep-playing", "film"),
      position: optional(number),
    }),
  }),
  object({
    t: literal("chat"),
    messages: array(object({ id: integer, name: isName, text: chatText, at: number }), CHAT_KEPT),
  }),
  object({ t: literal("tracks"), film: id, tracks: isTracks }),
  object({ t: literal("cues"), film: id, lines: isSubtitleLines, scanned: number }),
  object({
    t: literal("deputy"),
    chain: isChain,
    approved: array(object({ key: string(200, 1), heir: orNone(string(43, 43)) }), HEIRS_MAX),
    removed: optional(array(string(200, 1), HEIRS_MAX)),
  }),
  object({ t: literal("share"), from: array(id, ROOM_SIZE), to: array(id, ROOM_SIZE) }),
  object({ t: literal("peer"), from: id, link: integer, signal: isPeerSignal }),
  object({ t: literal("prints"), film: id, batch: integer, prints: array(string(43, 43), PRINTS_BATCH) }),
  object({ t: literal("stats"), people: array(object({ id, ...stats }), ROOM_SIZE), upload: number }),
);
