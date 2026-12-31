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

export type Action = { kind: "play" } | { kind: "pause" } | { kind: "seek"; position: number };

/** Room messages sent over the `control` data channel. */
export type ToHost = { t: "ping"; sentAt: number } | { t: "action"; action: Action };

export type ToGuest =
  | { t: "pong"; sentAt: number; hostTime: number }
  | { t: "film"; film: Film }
  | { t: "state"; state: RoomState };
