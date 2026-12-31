import { DurableObject } from "cloudflare:workers";
import { sha256, toBase64Url, utf8 } from "../shared/bytes";
import { ROOM_LIFETIME, SERVER_MAX_MESSAGE, SERVER_MAX_PER_SECOND, SERVER_MAX_SOCKETS } from "../shared/constants";
import { HOST_ID, isSealed, type ErrorCode, type FromServer, type IceServer, type ToServer } from "../shared/signaling";
import { either, literal, object, parseJson, string, type Check } from "../shared/validate";

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  TURN_KEY_ID?: string;
  TURN_API_TOKEN?: string;
  /** Overrides how long an empty room is remembered, in milliseconds. Only for tests. */
  ROOM_LIFETIME?: string;
}

const isToServer: Check<ToServer> = either(
  object({ t: literal("host"), token: string(43, 43) }),
  object({ t: literal("guest", "ice") }),
  object({ t: literal("relay"), to: string(36, 1), msg: isSealed }),
) as Check<ToServer>;

const STUN_ONLY: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
const TURN_LIFETIME_SECONDS = 12 * 60 * 60;

/**
 * Introduces browsers to each other, without being able to read what they say. A socket has no peer ID until it says
 * whether it is the host or a guest. Only a hash of the host's token is stored, and message contents are never logged.
 */
export class Room extends DurableObject<Env> {
  /** Messages per socket in the current second. Losing this when the object sleeps is fine: that takes a quiet spell. */
  private readonly recent = new WeakMap<WebSocket, { second: number; count: number }>();

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    const isFull = this.ctx.getWebSockets().length >= SERVER_MAX_SOCKETS;
    this.ctx.acceptWebSocket(server);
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
    }
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    const peerId = peerIdOf(socket);
    socket.serializeAttachment(null);
    if (peerId === HOST_ID) {
      this.sendToGuests({ t: "host-offline" });
    } else if (peerId) {
      this.sendTo(HOST_ID, { t: "peer-gone", peerId });
    }
    if (!this.ctx.getWebSockets().some((other) => other !== socket)) {
      await this.ctx.storage.setAlarm(Date.now() + Number(this.env.ROOM_LIFETIME ?? ROOM_LIFETIME));
    }
  }

  override webSocketError(socket: WebSocket): Promise<void> {
    return this.webSocketClose(socket);
  }

  /** The room has been empty for its whole lifetime, unless someone came back. */
  override async alarm(): Promise<void> {
    if (this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAll();
    }
  }

  private isTooFast(socket: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const previous = this.recent.get(socket);
    const count = previous?.second === second ? previous.count + 1 : 1;
    this.recent.set(socket, { second, count });
    return count > SERVER_MAX_PER_SECOND;
  }

  private async joinAsHost(socket: WebSocket, token: string): Promise<void> {
    const hash = toBase64Url(await sha256(utf8(token)));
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

  private async joinAsGuest(socket: WebSocket): Promise<void> {
    if (!(await this.ctx.storage.get("hostTokenHash"))) {
      return refuse(socket, "not-found");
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
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${TURN_API_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: TURN_LIFETIME_SECONDS }),
      },
    );
    if (!response.ok) {
      console.error(`TURN credentials request failed with status ${response.status}`);
      return STUN_ONLY;
    }
    const { iceServers } = await response.json<{ iceServers: IceServer[] }>();
    // Browsers block port 53, and trying it only slows connecting down
    return iceServers.map((server) => ({
      ...server,
      urls: [server.urls].flat().filter((url) => !/:53(\?|$)/.test(url)),
    }));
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
    for (const socket of this.ctx.getWebSockets()) {
      const peerId = peerIdOf(socket);
      if (peerId && peerId !== HOST_ID) {
        send(socket, message);
      }
    }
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
