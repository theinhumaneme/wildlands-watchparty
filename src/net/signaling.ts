import { ALIVE_INTERVAL, END_LIMIT, SERVER_MAX_PER_SECOND } from "../../shared/constants";
import {
  ALIVE,
  ALIVE_ANSWER,
  type ErrorCode,
  type FromServer,
  type IceServer,
  type ToServer,
} from "../../shared/signaling";
import type { Opened, Sealer } from "../crypto/sealing";

const RETRY_DELAYS = [500, 1000, 2000, 5000, 10_000];
/** Stay under the server's limit, with room for its clock and ours disagreeing about where a second starts. */
const MAX_PER_SECOND = Math.floor(SERVER_MAX_PER_SECOND / 2) - 1;

export interface SignalingEvents {
  onReady: (hostOnline: boolean) => void;
  onSealed: (from: string, message: Opened) => void;
  onHostOnline?: () => void;
  onHostOffline?: () => void;
  /** This guest is the host now, and only people with these token hashes may still take over. */
  onClaimed?: (heirs: string[]) => void;
  /** This host has handed the room over. */
  onTransferred?: () => void;
  onPeerGone?: (peerId: string) => void;
  /** The server can't be reached, and won't be tried again. */
  onStopped: (reason: ErrorCode | "replaced") => void;
}

/** The connection to the room server. It reconnects by itself, and everything it relays is sealed. */
export class Signaling {
  private socket?: WebSocket;
  private self: string | null = null;
  private stopped = false;
  private failures = 0;
  private sentAt: number[] = [];
  private heirs?: string[];
  private readonly timer = setInterval(() => this.sayAlive(), ALIVE_INTERVAL);
  private onEnded?: () => void;
  private iceRequests: ((servers: IceServer[]) => void)[] = [];
  /** Sealing and opening take time, so these keep messages in order. */
  private outgoing: Promise<void> = Promise.resolve();
  private incoming: Promise<void> = Promise.resolve();

  constructor(
    private readonly roomId: string,
    private readonly hello: ToServer,
    private readonly sealer: Sealer,
    private readonly events: SignalingEvents,
  ) {
    this.connect();
  }

  /** Seals a message for one peer. It's lost if the server can't be reached, so callers must be ready to repeat it. */
  sendTo(peerId: string, message: object): void {
    this.outgoing = this.outgoing.then(async () => {
      if (this.self) {
        const msg = await this.sealer.seal(this.self, peerId, JSON.stringify(message));
        await this.pace();
        this.send({ t: "relay", to: peerId, msg });
      }
    });
  }

  /** Asks the server how to connect past firewalls. Only the host may. */
  iceServers(): Promise<IceServer[]> {
    return new Promise((resolve) => {
      // One answer is for everyone who is waiting for it
      if (this.iceRequests.push(resolve) === 1) {
        this.send({ t: "ice" });
      }
    });
  }

  /** Tells the server who may take over. Only for the host. */
  setHeirs(hashes: string[]): void {
    if (hashes.join() !== this.heirs?.join()) {
      this.heirs = hashes;
      this.send({ t: "heirs", hashes });
    }
  }

  /** Makes the guest with this ID and token hash the host. */
  transfer(peerId: string, hash: string): void {
    this.send({ t: "transfer", to: peerId, hash });
  }

  /** Asks to take over from a host who's gone. */
  claim(token: string): void {
    this.send({ t: "claim", token });
  }

  /** Has the server forget the room. False if it couldn't be reached. */
  end(): Promise<boolean> {
    return new Promise((resolve) => {
      this.onEnded = () => resolve(true);
      setTimeout(() => resolve(false), this.self ? END_LIMIT : 0);
      this.send({ t: "end" });
    });
  }

  /** Resolves once everything sent so far has been handed to the browser. */
  async flush(): Promise<void> {
    await this.outgoing;
  }

  close(): void {
    this.stopped = true;
    clearInterval(this.timer);
    this.socket?.close();
  }

  private connect(): void {
    const url = new URL(`/api/rooms/${this.roomId}`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      this.send(this.hello);
      this.sayAlive();
    };
    socket.onmessage = ({ data }) => {
      if (data === ALIVE_ANSWER) {
        return;
      }
      this.incoming = this.incoming
        .then(() => this.receive(JSON.parse(data as string) as FromServer))
        .catch((error: unknown) => console.error("[signaling] could not handle a message", error));
    };
    socket.onclose = ({ reason }) => {
      this.self = null;
      if (reason === "Replaced") {
        this.stop("replaced");
      }
      if (!this.stopped) {
        const delay = RETRY_DELAYS[Math.min(this.failures++, RETRY_DELAYS.length - 1)];
        setTimeout(() => !this.stopped && this.connect(), delay);
      }
    };
  }

  private async receive(message: FromServer): Promise<void> {
    switch (message.t) {
      case "ready":
        this.self = message.peerId;
        this.failures = 0;
        if (this.iceRequests.length > 0) {
          this.send({ t: "ice" }); // The connection dropped before the answer came
        }
        if (this.heirs) {
          this.send({ t: "heirs", hashes: this.heirs });
        }
        return this.events.onReady(message.hostOnline);
      case "relay": {
        const opened = this.self && (await this.sealer.open(message.from, this.self, message.msg));
        return opened ? this.events.onSealed(message.from, opened) : undefined;
      }
      case "ice":
        return this.iceRequests.splice(0).forEach((resolve) => resolve(message.iceServers));
      case "host-online":
        return this.events.onHostOnline?.();
      case "host-offline":
        return this.events.onHostOffline?.();
      case "claimed":
        return this.events.onClaimed?.(message.heirs);
      case "ended":
        return this.onEnded?.();
      case "transferred":
        return this.events.onTransferred?.();
      case "peer-gone":
        this.sealer.forget(message.peerId);
        return this.events.onPeerGone?.(message.peerId);
      case "error":
        if (message.code === "not-found" || message.code === "bad-token") {
          this.stop(message.code);
        }
    }
  }

  private stop(reason: ErrorCode | "replaced"): void {
    if (!this.stopped) {
      this.close();
      this.events.onStopped(reason);
    }
  }

  private send(message: ToServer): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private sayAlive(): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(ALIVE);
    }
  }

  private async pace(): Promise<void> {
    const oldest = this.sentAt.at(-MAX_PER_SECOND);
    const wait = oldest === undefined ? 0 : oldest + 1000 - performance.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    this.sentAt = [...this.sentAt.slice(1 - MAX_PER_SECOND), performance.now()];
  }
}
