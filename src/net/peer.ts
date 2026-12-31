/*
 * Adapted from howardchung/watchparty, src/utils/webrtcPeer.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 */
import { CONNECT_LIMIT, DISCONNECTED_LIMIT } from "../../shared/constants";
import type { PeerSignal } from "../../shared/entry";

/**
 * One WebRTC connection between the host and a guest. The host always makes the offer, so the two sides can never
 * collide. Signals are handled one at a time, and ICE candidates that arrive before the description are held back.
 */
export class Peer {
  readonly pc: RTCPeerConnection;
  private queue: Promise<void> = Promise.resolve();
  private pendingIce: RTCIceCandidateInit[] = [];
  /** Runs out when connecting takes too long, or an interruption lasts too long. */
  private deadline: ReturnType<typeof setTimeout>;

  constructor(
    iceServers: RTCIceServer[],
    private readonly sendSignal: (signal: PeerSignal) => void,
    /** The connection failed, took too long, or was interrupted for too long. */
    onFailed: () => void,
  ) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.sendSignal({ ice: candidate.toJSON() as PeerSignal["ice"] });
      }
    };
    this.deadline = setTimeout(onFailed, CONNECT_LIMIT);
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === "connecting") {
        return; // The deadline still counts
      }
      clearTimeout(this.deadline);
      if (state === "failed") {
        onFailed();
      } else if (state === "disconnected") {
        this.deadline = setTimeout(onFailed, DISCONNECTED_LIMIT);
      }
    };
  }

  offer(): void {
    this.enqueue(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      this.sendDescription();
    });
  }

  handleSignal(signal: PeerSignal): void {
    this.enqueue(async () => {
      if (signal.ice) {
        if (this.pc.remoteDescription) {
          await this.pc.addIceCandidate(signal.ice);
        } else {
          this.pendingIce.push(signal.ice);
        }
      }
      if (signal.sdp) {
        await this.pc.setRemoteDescription(signal.sdp);
        for (const candidate of this.pendingIce.splice(0)) {
          await this.pc.addIceCandidate(candidate);
        }
        if (signal.sdp.type === "offer") {
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          this.sendDescription();
        }
      }
    });
  }

  close(): void {
    clearTimeout(this.deadline);
    this.pc.close();
  }

  private sendDescription(): void {
    if (this.pc.localDescription) {
      this.sendSignal({ sdp: this.pc.localDescription.toJSON() as PeerSignal["sdp"] });
    }
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue
      .then(() => (this.pc.signalingState === "closed" ? undefined : task()))
      .catch((error: unknown) => console.warn("[peer] signal failed", error));
  }
}
