import { NAME_MAX, ROOM_SIZE } from "./constants";
import { array, boolean, either, integer, literal, number, object, string, type Check } from "./validate";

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
  running: boolean;
  /** Seconds into the film at `hostTime`. */
  position: number;
  /** The host's `performance.now()`, in milliseconds. */
  hostTime: number;
}

/** Someone in the room. Names aren't unique, so everything else goes by `id`. */
export interface Person {
  id: string;
  name: string;
}

export type Action = { kind: "play" } | { kind: "pause" } | { kind: "seek"; position: number };

/** Room messages sent over the `control` data channel. */
export type ToHost = { t: "ping"; sentAt: number } | { t: "action"; action: Action };

export type ToGuest =
  | { t: "pong"; sentAt: number; hostTime: number }
  /** Everyone in the room, host first. `you` is the receiver's own ID. */
  | { t: "members"; members: Person[]; you: string }
  | { t: "film"; film: Film }
  | { t: "state"; state: RoomState };

export const isToHost: Check<ToHost> = either(
  object({ t: literal("ping"), sentAt: number }),
  object({
    t: literal("action"),
    action: either(object({ kind: literal("play", "pause") }), object({ kind: literal("seek"), position: number })),
  }),
) as Check<ToHost>;

export const isToGuest: Check<ToGuest> = either(
  object({ t: literal("pong"), sentAt: number, hostTime: number }),
  object({
    t: literal("members"),
    members: array(object({ id: string(64, 1), name: string(NAME_MAX, 1) }), ROOM_SIZE),
    you: string(64, 1),
  }),
  object({ t: literal("film"), film: object({ filmId: string(64, 1), name: string(500), size: integer }) }),
  object({
    t: literal("state"),
    state: object({
      rev: integer,
      filmId: string(64, 1),
      running: boolean,
      position: number,
      hostTime: number,
    }),
  }),
);
