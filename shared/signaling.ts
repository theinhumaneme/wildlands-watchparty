/** Messages between a browser and the room server. */
export type ToServer =
  | { t: "host"; token: string }
  | { t: "guest" }
  | { t: "relay"; to: string; msg: unknown }
  | { t: "ice" };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type ErrorCode = "not-found" | "busy" | "bad-token" | "too-large" | "rate-limited";

export type FromServer =
  | { t: "ready"; peerId: string; hostOnline: boolean }
  | { t: "relay"; from: string; msg: unknown }
  | { t: "host-online" }
  | { t: "host-offline" }
  | { t: "peer-gone"; peerId: string }
  | { t: "ice"; iceServers: IceServer[] }
  | { t: "error"; code: ErrorCode };

export const HOST_ID = "host";
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
