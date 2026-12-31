import { NAME_MAX } from "./constants";
import type { IceServer } from "./signaling";
import { array, either, integer, literal, object, optional, string, type Check } from "./validate";

/** Messages sealed between the host and a guest, used to get in and to connect. */
export interface JoinRequest {
  kind: "join";
  name: string;
  /** Repeated in the answer, so an answer can't be passed off as one to a different request. */
  nonce: string;
}

export type Result = "approved" | "denied" | "full";

export interface Decision {
  kind: "decision";
  nonce: string;
  result: Result;
}

export interface PeerSignal {
  sdp?: { type: "offer" | "answer"; sdp: string };
  ice?: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null };
}

/** Part of setting up connection number `conn`. Numbers go up, and anything with an older one is ignored. */
export interface Signal {
  kind: "signal";
  conn: number;
  signal: PeerSignal;
}

export type FromGuest = JoinRequest | Signal;

export type FromHost =
  | Decision
  /** The host is about to connect. Only sent to approved guests, because it can carry relay credentials. */
  | { kind: "connect"; conn: number; iceServers: IceServer[] }
  | Signal
  | { kind: "closed"; reason: ClosedReason };

/** Removed by the host, replaced by the same guest in another tab, or the host ended the room for everyone. */
export type ClosedReason = "removed" | "replaced" | "ended";

const nonce = string(43, 16);
const line = string(1000);
const nullable = <T>(check: Check<T>) => optional(either(check, literal(null)));

export const isPeerSignal: Check<PeerSignal> = object({
  sdp: optional(object({ type: literal("offer", "answer"), sdp: string(32 * 1024) })),
  ice: optional(
    object({
      candidate: line,
      sdpMid: nullable(line),
      sdpMLineIndex: nullable(integer),
      usernameFragment: nullable(line),
    }),
  ),
});

const isSignal: Check<Signal> = object({ kind: literal("signal"), conn: integer, signal: isPeerSignal });

const isName: Check<string> = (value): value is string => string(NAME_MAX, 1)(value) && value === cleanName(value);

export const isFromGuest: Check<FromGuest> = either(object({ kind: literal("join"), name: isName, nonce }), isSignal);

export const isFromHost: Check<FromHost> = either(
  object({ kind: literal("decision"), nonce, result: literal("approved", "denied", "full") }),
  object({
    kind: literal("connect"),
    conn: integer,
    iceServers: array(
      object({ urls: either(line, array(line, 20)), username: optional(line), credential: optional(line) }),
      10,
    ),
  }),
  isSignal,
  object({ kind: literal("closed"), reason: literal("removed", "replaced", "ended") }),
);

/** A name without the spaces, control and direction characters that could make it look like something else. */
export function cleanName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}
