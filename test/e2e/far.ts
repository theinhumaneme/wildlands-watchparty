import { createSocket, type Socket } from "node:dgram";
import type { Page } from "@playwright/test";

/** What lies between two homes. */
export interface Distance {
  /** There and back, in milliseconds. */
  roundTrip: number;
  /** How many packets get lost, from 0 to 1. */
  loss: number;
  /** The most that each side can send, in megabits per second. */
  speed: number;
}

/** How long a home's router lets packets wait before it drops them, in milliseconds. */
const QUEUE = 150;

/**
 * Puts a distance between pages on this computer. Every address that one page learns of another is replaced with one
 * of ours, which passes packets on late, not faster than allowed, and not all of them.
 */
export class FarApart {
  private readonly doors = new Map<string, Promise<Socket>>();
  /** Whose address it is, and until when their line is busy. */
  private readonly owners = new Map<string, string>();
  private readonly busyUntil = new Map<string, number>();

  private readonly onTheWay: { at: number; send: () => void }[] = [];
  private isDelivering = false;

  constructor(private readonly distance: Distance) {}

  async add(page: Page, name: string): Promise<void> {
    await page.exposeFunction("ownAddress", (address: string, port: number) => {
      this.owners.set(`${address}:${port}`, name);
    });
    await page.exposeFunction(
      "farAddress",
      async (address: string, port: number) => (await this.door(address, port)).address().port,
    );
    await page.addInitScript(() => {
      const far = window as unknown as {
        ownAddress: (address: string, port: number) => Promise<void>;
        farAddress: (address: string, port: number) => Promise<number>;
      };
      const replace = async (line: string) => {
        const parts = line.split(" ");
        const isUsable = parts[2]?.toLowerCase() === "udp" && parts[7] === "host" && /^\d+\.\d/.test(parts[4]!);
        if (!isUsable) {
          return null; // Would be a way around
        }
        parts[5] = String(await far.farAddress(parts[4]!, Number(parts[5])));
        return parts.join(" ");
      };
      const { addIceCandidate, setRemoteDescription } = RTCPeerConnection.prototype;
      RTCPeerConnection.prototype.addIceCandidate = async function (this: RTCPeerConnection, given?: any) {
        const candidate = given?.candidate ? await replace(given.candidate) : null;
        if (candidate) {
          await (addIceCandidate as Function).call(this, { ...(given.toJSON?.() ?? given), candidate });
        }
      } as never;
      RTCPeerConnection.prototype.setRemoteDescription = async function (this: RTCPeerConnection, given: any) {
        const lines = (given.sdp as string).split("\r\n");
        const kept = await Promise.all(
          lines.map(async (line) => {
            const candidate = line.startsWith("a=candidate") ? await replace(line.slice(2)) : line;
            return candidate === null ? [] : [line === candidate ? line : `a=${candidate}`];
          }),
        );
        return (setRemoteDescription as Function).call(this, { type: given.type, sdp: kept.flat().join("\r\n") });
      } as never;
      const Original = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Original {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          this.addEventListener("icecandidate", ({ candidate }) => {
            if (candidate?.address && candidate.port) {
              void far.ownAddress(candidate.address, candidate.port);
            }
          });
        }
      };
    });
  }

  private deliver(): void {
    if (this.isDelivering) {
      return;
    }
    this.isDelivering = true;
    const tick = () => {
      const now = performance.now();
      this.onTheWay.sort((a, b) => a.at - b.at); // Nearly sorted already, and equal ones keep their order
      const count = this.onTheWay.findIndex(({ at }) => at > now);
      this.onTheWay.splice(0, count === -1 ? this.onTheWay.length : count).forEach(({ send }) => send());
      if (this.onTheWay.length > 0) {
        setTimeout(tick, 1);
      } else {
        this.isDelivering = false;
      }
    };
    setTimeout(tick, 1);
  }

  close(): void {
    for (const door of this.doors.values()) {
      void door.then((socket) => socket.close());
    }
    this.doors.clear();
    this.onTheWay.length = 0;
  }

  /** Our stand-in for a real address: what's sent there gets to it, coming from the sender's own stand-in. */
  private door(address: string, port: number): Promise<Socket> {
    const key = `${address}:${port}`;
    let door = this.doors.get(key);
    if (!door) {
      door = new Promise((resolve) => {
        const socket = createSocket({ type: "udp4", recvBufferSize: 4 * 1024 * 1024, sendBufferSize: 4 * 1024 * 1024 });
        socket.on("message", (data, from) => void this.pass(data, from.address, from.port, address, port));
        socket.on("error", (error) => console.log("[far]", error.message));
        socket.bind(0, address, () => resolve(socket));
      });
      this.doors.set(key, door);
    }
    return door;
  }

  private async pass(data: Buffer, from: string, fromPort: number, to: string, toPort: number): Promise<void> {
    const { roundTrip, loss, speed } = this.distance;
    const line = this.owners.get(`${from}:${fromPort}`) ?? `${from}:${fromPort}`;
    const now = performance.now();
    const start = Math.max(now, this.busyUntil.get(line) ?? 0);
    if (start - now > QUEUE || Math.random() < loss) {
      return;
    }
    const sentAt = start + ((data.length + 28) * 8) / (speed * 1000);
    this.busyUntil.set(line, sentAt);
    const socket = await this.door(from, fromPort);
    // One line per direction, because separate timers could change the order
    this.onTheWay.push({ at: sentAt + roundTrip / 2, send: () => socket.send(data, toPort, to) });
    this.deliver();
  }
}
