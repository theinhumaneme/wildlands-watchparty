import { SPEED_WINDOW } from "../../shared/constants";
import type { Stats } from "../../shared/control";
import type { Follower } from "../room/follow";

/** Measures bytes per second from a total that keeps growing, over the last few seconds. */
export class Speed {
  private samples: { at: number; total: number }[] = [];

  add(at: number, total: number): void {
    // Keep one sample from before the window, so that the whole window is covered
    const before = this.samples.filter((sample) => at - sample.at >= SPEED_WINDOW).slice(-1);
    const within = this.samples.filter((sample) => at - sample.at < SPEED_WINDOW);
    this.samples = [...before, ...within, { at, total }];
  }

  get perSecond(): number {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    return first && last && last.at > first.at
      ? Math.max(0, ((last.total - first.total) * 1000) / (last.at - first.at))
      : 0;
  }
}

/** The part of someone's stats that comes from their own video. */
export function videoStats(video: HTMLVideoElement, { ahead, distance }: Follower): Stats {
  const droppedFrames = video.getVideoPlaybackQuality().droppedVideoFrames;
  return { ahead, distance, droppedFrames, speed: null, isRelayed: null, roundTrip: null, from: null, upload: null };
}

export interface LinkStats {
  isRelayed: boolean | null;
  roundTrip: number | null;
  bytesSent: number;
}

/** How a connection is going. Addresses are in these reports too, and must not leave this function. */
export async function readLink(pc: RTCPeerConnection): Promise<LinkStats> {
  const reports = new Map<string, Record<string, unknown>>();
  (await pc.getStats()).forEach((report: { id: string }) => reports.set(report.id, { ...report }));
  const all = [...reports.values()];
  const transport = all.find(({ type }) => type === "transport");
  const pair =
    reports.get(String(transport?.selectedCandidatePairId)) ??
    all.find(
      ({ type, selected, nominated, state }) =>
        type === "candidate-pair" && (selected || (nominated && state === "succeeded")),
    );
  if (!pair) {
    return { isRelayed: null, roundTrip: null, bytesSent: 0 };
  }
  const kinds = [pair.localCandidateId, pair.remoteCandidateId].map((id) => reports.get(String(id))?.candidateType);
  return {
    isRelayed: kinds.includes("relay"),
    roundTrip: typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : null,
    bytesSent: Number(pair.bytesSent ?? 0),
  };
}
