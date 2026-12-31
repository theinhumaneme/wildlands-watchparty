import { NAME_MAX, ROOM_SIZE } from "./constants";
import { array, boolean, either, integer, literal, number, object, optional, string, type Check } from "./validate";

export interface Film {
  filmId: string;
  name: string;
  size: number;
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

export type MemberStatus = "loading" | "ready" | "away";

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

export type Action = { kind: "play" } | { kind: "pause" } | { kind: "seek"; position: number };

/** Room messages sent over the `control` data channel. */
export type ToHost =
  | { t: "ping"; sentAt: number }
  | { t: "action"; action: Action }
  /** How `film` is loading for this guest. */
  | { t: "status"; film: string; status: MemberStatus }
  | { t: "keep-playing" };

export type ToGuest =
  | { t: "pong"; sentAt: number; hostTime: number }
  /** The first message on every connection. `you` is the receiver's own ID. */
  | { t: "welcome"; members: Person[]; you: string; film: Film; state: RoomState }
  /** Everyone in the room, host first. */
  | { t: "members"; members: Person[] }
  | { t: "film"; film: Film; state: RoomState }
  | { t: "state"; state: RoomState }
  | { t: "notice"; notice: Notice };

const id = string(64, 1);
const isStatus: Check<MemberStatus> = literal("loading", "ready", "away");
const isName = string(NAME_MAX, 1);
const isFilm: Check<Film> = object({ filmId: id, name: string(500), size: integer });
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

export const isToHost: Check<ToHost> = either(
  object({ t: literal("ping"), sentAt: number }),
  object({
    t: literal("action"),
    action: either(object({ kind: literal("play", "pause") }), object({ kind: literal("seek"), position: number })),
  }),
  object({ t: literal("status"), film: id, status: isStatus }),
  object({ t: literal("keep-playing") }),
) as Check<ToHost>;

export const isToGuest: Check<ToGuest> = either(
  object({ t: literal("pong"), sentAt: number, hostTime: number }),
  object({ t: literal("welcome"), members: isMembers, you: id, film: isFilm, state: isState }),
  object({ t: literal("members"), members: isMembers }),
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
);
