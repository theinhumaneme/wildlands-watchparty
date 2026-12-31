import { CHAIN_MAX } from "./constants";
import { array, integer, literal, object, optional, string, type Check } from "./validate";

/** What two browsers exchange through the server. Only they can read it. */
export interface Sealed {
  v: 1;
  iv: string;
  ct: string;
}

export const isSealed: Check<Sealed> = object({ v: literal(1), iv: string(16, 16), ct: string(64 * 1024, 1) });

/** The server answers this by itself, without waking the room, and remembers when. */
export const ALIVE = "alive";
export const ALIVE_ANSWER = "ok";

/** Says that `pub` may host the room, signed by the one before it in the chain. The first is the room's creator. */
export interface Mandate {
  pub: string;
  /** Empty for the creator, whose key is in the room's link. */
  sig: string;
}

export const isChain: Check<Mandate[]> = array(object({ pub: string(200, 1), sig: string(200) }), CHAIN_MAX);

/** What's inside `Sealed`. `sig` covers the sender, the receiver, `seq` and `body`, and `pub` is the key to check it. */
export interface Inner {
  seq: number;
  body: string;
  pub: string;
  sig: string;
  /** From hosts who didn't create the room: why they may host it. */
  chain?: Mandate[] | undefined;
}

export const isInner: Check<Inner> = object({
  seq: integer,
  body: string(48 * 1024),
  pub: string(200, 1),
  sig: string(200, 1),
  chain: optional(isChain),
});

/** Messages between a browser and the room server. */
export type ToServer =
  | { t: "host"; token: string }
  | { t: "guest" }
  | { t: "relay"; to: string; msg: Sealed }
  | { t: "ice" }
  /** From the host: hashes of the tokens of everyone who may take over when the host is gone. */
  | { t: "heirs"; hashes: string[] }
  /** From the host: makes one of the heirs the host, right now. */
  | { t: "transfer"; to: string; hash: string }
  /** From the host: forgets the room. */
  | { t: "end" }
  /** From a guest: asks to take over. */
  | { t: "claim"; token: string };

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
  /** The receiver is the host from now on, and should come back as such. `heirs` are the hashes of who may take over. */
  | { t: "claimed"; heirs: string[] }
  /** The receiver isn't the host any more, as they asked. */
  | { t: "transferred" }
  /** The room is gone from the server. */
  | { t: "ended" }
  | { t: "peer-gone"; peerId: string }
  | { t: "ice"; iceServers: IceServer[] }
  | { t: "error"; code: ErrorCode };

export const HOST_ID = "host";
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
