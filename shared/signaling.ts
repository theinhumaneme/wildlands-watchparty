import { integer, literal, object, string, type Check } from "./validate";

/** What two browsers exchange through the server. Only they can read it. */
export interface Sealed {
  v: 1;
  iv: string;
  ct: string;
}

export const isSealed: Check<Sealed> = object({ v: literal(1), iv: string(16, 16), ct: string(64 * 1024, 1) });

/** What's inside `Sealed`. `sig` covers the sender, the receiver, `seq` and `body`, and `pub` is the key to check it. */
export interface Inner {
  seq: number;
  body: string;
  pub: string;
  sig: string;
}

export const isInner: Check<Inner> = object({
  seq: integer,
  body: string(48 * 1024),
  pub: string(200, 1),
  sig: string(200, 1),
});

/** Messages between a browser and the room server. */
export type ToServer =
  | { t: "host"; token: string }
  | { t: "guest" }
  | { t: "relay"; to: string; msg: Sealed }
  | { t: "ice" };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type ErrorCode = "not-found" | "busy" | "bad-token" | "too-large" | "rate-limited";

export type FromServer =
  | { t: "ready"; peerId: string; hostOnline: boolean }
  | { t: "relay"; from: string; msg: Sealed }
  | { t: "host-online" }
  | { t: "host-offline" }
  | { t: "peer-gone"; peerId: string }
  | { t: "ice"; iceServers: IceServer[] }
  | { t: "error"; code: ErrorCode };

export const HOST_ID = "host";
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
