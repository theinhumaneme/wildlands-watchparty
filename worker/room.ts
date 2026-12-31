import { DurableObject } from "cloudflare:workers";
import { HOST_ID, type FromServer, type IceServer, type ToServer } from "../shared/signaling";

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  TURN_KEY_ID?: string;
  TURN_API_TOKEN?: string;
}

const STUN_ONLY: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
const TURN_LIFETIME_SECONDS = 12 * 60 * 60;

/** Introduces browsers to each other. A socket has no peer ID until it says whether it is the host or a guest. */
export class Room extends DurableObject<Env> {
  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = parse(data);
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

  override webSocketClose(socket: WebSocket): void {
    const peerId = peerIdOf(socket);
    if (peerId === HOST_ID) {
      this.sendToGuests({ t: "host-offline" });
    } else if (peerId) {
      this.sendTo(HOST_ID, { t: "peer-gone", peerId });
    }
  }

  private async joinAsHost(socket: WebSocket, token: unknown): Promise<void> {
    if (typeof token !== "string") {
      return;
    }
    const hash = await sha256(token);
    const stored = await this.ctx.storage.get<string>("hostTokenHash");
    if (stored && stored !== hash) {
      send(socket, { t: "error", code: "bad-token" });
      return;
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
      send(socket, { t: "error", code: "not-found" });
      return;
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

function parse(data: string | ArrayBuffer): ToServer | null {
  if (typeof data !== "string") {
    return null;
  }
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === "object" && value !== null ? (value as ToServer) : null;
  } catch {
    return null;
  }
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
