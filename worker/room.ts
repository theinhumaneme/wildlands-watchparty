import { DurableObject } from "cloudflare:workers";
import { hashToken, utf8 } from "../shared/bytes";
import {
  HEIRS_MAX,
  HELLO_LIMIT,
  ROOM_LIFETIME,
  SERVER_MAX_MESSAGE,
  SERVER_MAX_PER_SECOND,
  SERVER_MAX_SOCKETS,
  SERVER_SPARE_SOCKETS,
  SILENT_AFTER,
  TAKEOVER_AFTER,
} from "../shared/constants";
import {
  ALIVE,
  ALIVE_ANSWER,
  HOST_ID,
  isSealed,
  type ErrorCode,
  type FromServer,
  type IceServer,
  type ToServer,
} from "../shared/signaling";
import { array, either, literal, object, parseJson, string, type Check } from "../shared/validate";

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  TURN_KEY_ID?: string;
  TURN_API_TOKEN?: string;
  /** Overrides how long an empty room is remembered, in milliseconds. Only for tests. */
  ROOM_LIFETIME?: string;
}

const isToServer: Check<ToServer> = either(
  object({ t: literal("host"), token: string(43, 43) }),
  object({ t: literal("guest", "ice", "end") }),
  object({ t: literal("claim"), token: string(43, 43) }),
  object({ t: literal("heirs"), hashes: array(string(43, 43), HEIRS_MAX) }),
  object({ t: literal("transfer"), to: string(36, 1), hash: string(43, 43) }),
  object({ t: literal("relay"), to: string(36, 1), msg: isSealed }),
) as Check<ToServer>;

const STUN_ONLY: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
const TURN_LIFETIME_SECONDS = 6 * 60 * 60;
/** How long the same credentials are given out, and how long asking for them may take, in milliseconds. */
const TURN_REUSED_FOR = 60 * 60 * 1000;
const TURN_LIMIT = 2000;
/**
 * How many credentials are given out in a day, over all rooms, because anyone can open rooms and relays cost money. One
 * more object that no room can have the name of keeps count.
 */
const TURN_PER_DAY = 200;
const TURN_COUNTER = "relays";
const DAY = 24 * 60 * 60 * 1000;

/**
 * Introduces browsers to each other, without being able to read what they say. A socket has no peer ID until it says
 * whether it is the host or a guest. Only hashes of the tokens of the host and of those who may take over are stored,
 * and message contents are never logged.
 */
export class Room extends DurableObject<Env> {
  /** Messages per socket in the current second. Losing this when the object sleeps is fine: that takes a quiet spell. */
  private readonly recent = new WeakMap<WebSocket, { second: number; count: number }>();
  /** The last relay credentials. Losing these too is fine. */
  private relays?: { at: number; servers: IceServer[] };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ALIVE, ALIVE_ANSWER));
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    const sockets = this.ctx.getWebSockets();
    const isFull = sockets.length - this.dropStrangers() >= SERVER_MAX_SOCKETS + SERVER_SPARE_SOCKETS;
    this.ctx.acceptWebSocket(server, [String(Date.now())]);
    const checkAt = Date.now() + HELLO_LIMIT;
    if (((await this.ctx.storage.getAlarm()) ?? Infinity) > checkAt) {
      await this.ctx.storage.setAlarm(checkAt);
    }
    if (isFull) {
      refuse(server, "busy");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if ((typeof data === "string" ? utf8(data) : data).byteLength > SERVER_MAX_MESSAGE) {
      return refuse(socket, "too-large");
    }
    if (this.isTooFast(socket)) {
      return refuse(socket, "rate-limited");
    }
    const message = parseJson(data, isToServer);
    if (!message) {
      return;
    }
    const peerId = peerIdOf(socket);
    switch (message.t) {
      case "host":
        return peerId ? undefined : this.joinAsHost(socket, message.token);
      case "guest":
        return peerId ? undefined : this.joinAsGuest(socket);
      case "relay":
        // Guests may reach only the host, and only the host may reach guests
        if (peerId && (peerId === HOST_ID) !== (message.to === HOST_ID)) {
          this.sendTo(message.to, { t: "relay", from: peerId, msg: message.msg });
        }
        return;
      case "ice":
        if (peerId === HOST_ID) {
          send(socket, { t: "ice", iceServers: await this.iceServers() });
        }
        return;
      case "heirs":
        return peerId === HOST_ID ? this.ctx.storage.put("heirs", message.hashes) : undefined;
      case "transfer":
        return peerId === HOST_ID ? this.transfer(socket, message.to, message.hash) : undefined;
      case "end":
        if (peerId === HOST_ID) {
          await this.ctx.storage.deleteAll();
          send(socket, { t: "ended" });
        }
        return;
      case "claim":
        return peerId && peerId !== HOST_ID ? this.claim(socket, message.token) : undefined;
    }
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    const peerId = peerIdOf(socket);
    socket.serializeAttachment(null);
    if (peerId === HOST_ID) {
      await this.ctx.storage.put("hostGoneAt", Date.now());
      this.sendToGuests({ t: "host-offline" });
    } else if (peerId) {
      this.sendTo(HOST_ID, { t: "peer-gone", peerId });
    }
    if (!this.ctx.getWebSockets().some((other) => other !== socket)) {
      await this.noteEmpty();
    }
  }

  override webSocketError(socket: WebSocket): Promise<void> {
    return this.webSocketClose(socket);
  }

  /** Someone may have been silent for too long, or the room empty for its whole lifetime. */
  override async alarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length > this.dropStrangers()) {
      if (sockets.some((socket) => !peerIdOf(socket))) {
        await this.ctx.storage.setAlarm(Date.now() + HELLO_LIMIT);
      }
      return;
    }
    const emptyAt = await this.ctx.storage.get<number>("emptyAt");
    if (sockets.length > 0 || emptyAt === undefined) {
      await this.noteEmpty();
    } else if (Date.now() >= emptyAt + this.lifetime) {
      await this.ctx.storage.deleteAll();
    } else {
      await this.ctx.storage.setAlarm(emptyAt + this.lifetime);
    }
  }

  /** Counts credentials for all rooms. False once there have been enough today. */
  async countRelay(): Promise<boolean> {
    const today = Math.floor(Date.now() / DAY);
    const { day, count } = (await this.ctx.storage.get<{ day: number; count: number }>("relays")) ?? {
      day: 0,
      count: 0,
    };
    const next = day === today ? count + 1 : 1;
    if (next > TURN_PER_DAY) {
      return false;
    }
    await this.ctx.storage.put("relays", { day: today, count: next });
    return true;
  }

  private get lifetime(): number {
    return Number(this.env.ROOM_LIFETIME ?? ROOM_LIFETIME);
  }

  private async noteEmpty(): Promise<void> {
    await this.ctx.storage.put("emptyAt", Date.now());
    await this.ctx.storage.setAlarm(Date.now() + this.lifetime);
  }

  /** Hangs up on those who never said who they are, so that they don't keep others out. Returns how many there were. */
  private dropStrangers(): number {
    const strangers = this.ctx
      .getWebSockets()
      .filter((socket) => !peerIdOf(socket) && Date.now() - Number(this.ctx.getTags(socket)[0]) >= HELLO_LIMIT);
    strangers.forEach((socket) => socket.close(1008, "Silent"));
    return strangers.length;
  }

  private isTooFast(socket: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const previous = this.recent.get(socket);
    const count = previous?.second === second ? previous.count + 1 : 1;
    this.recent.set(socket, { second, count });
    return count > SERVER_MAX_PER_SECOND;
  }

  private async joinAsHost(socket: WebSocket, token: string): Promise<void> {
    const hash = await hashToken(token);
    const stored = await this.ctx.storage.get<string>("hostTokenHash");
    if (stored && stored !== hash) {
      return refuse(socket, "bad-token");
    }
    if (!stored) {
      await this.ctx.storage.put("hostTokenHash", hash);
    }
    for (const old of this.socketsOf(HOST_ID)) {
      old.serializeAttachment(null);
      old.close(1000, "Replaced");
    }
    socket.serializeAttachment(HOST_ID);
    send(socket, { t: "ready", peerId: HOST_ID, hostOnline: true });
    this.sendToGuests({ t: "host-online" });
  }

  /**
   * Puts someone else in charge, and returns who may take over from them. That includes the one before them, in case
   * they don't show up.
   */
  private async crown(hash: string): Promise<string[]> {
    const before = await this.ctx.storage.get<string>("hostTokenHash");
    const heirs = (await this.ctx.storage.get<string[]>("heirs")) ?? [];
    const next = [...heirs.filter((heir) => heir !== hash), ...(before ? [before] : [])].slice(-HEIRS_MAX);
    await this.ctx.storage.put({ hostTokenHash: hash, heirs: next, hostGoneAt: Date.now() });
    return next;
  }

  private async transfer(socket: WebSocket, to: string, hash: string): Promise<void> {
    const heirs = (await this.ctx.storage.get<string[]>("heirs")) ?? [];
    if (!heirs.includes(hash) || this.socketsOf(to).length === 0) {
      return;
    }
    const next = await this.crown(hash);
    socket.serializeAttachment(null); // Not the host any more, even before it hangs up
    send(socket, { t: "transferred" });
    this.sendTo(to, { t: "claimed", heirs: next });
  }

  /** Lets one of the heirs take over, but only once the host has been gone for a while. */
  private async claim(socket: WebSocket, token: string): Promise<void> {
    const hash = await hashToken(token);
    const { storage } = this.ctx;
    const heirs = (await storage.get<string[]>("heirs")) ?? [];
    if ((await storage.get("hostTokenHash")) === hash) {
      return send(socket, { t: "claimed", heirs }); // They already are, but their page closed before it could note it
    }
    if (!heirs.includes(hash) || !(await this.isHostGone())) {
      return;
    }
    const next = await this.crown(hash);
    for (const old of this.socketsOf(HOST_ID)) {
      old.serializeAttachment(null);
      old.close(1000, "Silent");
    }
    send(socket, { t: "claimed", heirs: next });
  }

  /** A computer that loses its connection or power doesn't hang up, so a host who has gone silent counts as gone too. */
  private async isHostGone(): Promise<boolean> {
    const sockets = this.socketsOf(HOST_ID);
    if (sockets.length > 0) {
      return sockets.every((socket) => {
        const heardAt = this.ctx.getWebSocketAutoResponseTimestamp(socket);
        return heardAt !== null && Date.now() - heardAt.getTime() >= SILENT_AFTER;
      });
    }
    const goneAt = await this.ctx.storage.get<number>("hostGoneAt");
    if (goneAt === undefined) {
      await this.ctx.storage.put("hostGoneAt", Date.now()); // The server was restarted before it could note this
      return false;
    }
    return Date.now() - goneAt >= TAKEOVER_AFTER;
  }

  private async joinAsGuest(socket: WebSocket): Promise<void> {
    if (!(await this.ctx.storage.get("hostTokenHash"))) {
      return refuse(socket, "not-found");
    }
    if (this.guests().length >= SERVER_MAX_SOCKETS - 1) {
      return refuse(socket, "busy"); // One is always left for the host
    }
    const peerId = crypto.randomUUID();
    socket.serializeAttachment(peerId);
    send(socket, { t: "ready", peerId, hostOnline: this.socketsOf(HOST_ID).length > 0 });
  }

  private async iceServers(): Promise<IceServer[]> {
    const { TURN_KEY_ID, TURN_API_TOKEN } = this.env;
    if (!TURN_KEY_ID || !TURN_API_TOKEN) {
      return STUN_ONLY;
    }
    // Relays cost money, so not for someone who only opens rooms
    if (this.guests().length === 0) {
      return STUN_ONLY;
    }
    if (this.relays && Date.now() - this.relays.at < TURN_REUSED_FOR) {
      return this.relays.servers;
    }
    try {
      if (!(await this.env.ROOM.get(this.env.ROOM.idFromName(TURN_COUNTER)).countRelay())) {
        throw new Error("too many today");
      }
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${TURN_API_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ttl: TURN_LIFETIME_SECONDS }),
          signal: AbortSignal.timeout(TURN_LIMIT),
        },
      );
      if (!response.ok) {
        throw new Error(`status ${response.status}`);
      }
      const { iceServers } = await response.json<{ iceServers: IceServer[] }>();
      // Browsers block port 53, and trying it only slows connecting down
      const servers = iceServers.map((server) => ({
        ...server,
        urls: [server.urls].flat().filter((url) => !/:53(\?|$)/.test(url)),
      }));
      this.relays = { at: Date.now(), servers };
      return servers;
    } catch (error) {
      // Most people can connect without a relay, so nobody should be kept waiting for one
      console.error("TURN credentials request failed:", error instanceof Error ? error.message : "unknown error");
      return STUN_ONLY;
    }
  }

  private socketsOf(peerId: string): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => peerIdOf(socket) === peerId);
  }

  private sendTo(peerId: string, message: FromServer): void {
    for (const socket of this.socketsOf(peerId)) {
      send(socket, message);
    }
  }

  private sendToGuests(message: FromServer): void {
    this.guests().forEach((socket) => send(socket, message));
  }

  private guests(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => ![null, HOST_ID].includes(peerIdOf(socket)));
  }
}

function peerIdOf(socket: WebSocket): string | null {
  return socket.deserializeAttachment() as string | null;
}

function send(socket: WebSocket, message: FromServer): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function refuse(socket: WebSocket, code: ErrorCode): void {
  send(socket, { t: "error", code });
  socket.close(1008, code);
}
