/*
 * Adapted from howardchung/watchparty, src/utils/webrtcPeer.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 */

export interface PeerSignal {
  sdp?: RTCSessionDescriptionInit;
  ice?: RTCIceCandidateInit;
}

/**
 * One WebRTC connection between the host and a guest. The host always makes the offer, so the two sides can never
 * collide. Signals are handled one at a time, and ICE candidates that arrive before the description are held back.
 */
export class Peer {
  readonly pc: RTCPeerConnection;
  private queue: Promise<void> = Promise.resolve();
  private pendingIce: RTCIceCandidateInit[] = [];

  constructor(
    iceServers: RTCIceServer[],
    private readonly sendSignal: (signal: PeerSignal) => void,
    onFailed: () => void,
  ) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.sendSignal({ ice: candidate.toJSON() });
      }
    };
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === "failed") {
        onFailed();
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
    this.pc.close();
  }

  private sendDescription(): void {
    if (this.pc.localDescription) {
      this.sendSignal({ sdp: this.pc.localDescription.toJSON() as RTCSessionDescriptionInit });
    }
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue
      .then(() => (this.pc.signalingState === "closed" ? undefined : task()))
      .catch((error: unknown) => console.warn("[peer] signal failed", error));
  }
}
