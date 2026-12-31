/** Finds the subtitles in the host's film, in the background. */
import type { SubtitleLine } from "../../shared/tracks";
import { MatroskaSubtitles, type MatroskaTrack } from "./matroska";

export type FromScanner = { tracks: MatroskaTrack[] } | { lines: SubtitleLine[]; scanned: number };

/** Report at least this often, in milliseconds. */
const REPORT_INTERVAL = 500;
/** After working this long, in milliseconds, rest half as long, so that playing the film comes first. */
const WORK = 100;

const post = (message: FromScanner) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<{ file: File; position: number }>) => {
  const film = await MatroskaSubtitles.open(data.file);
  post({ tracks: film?.tracks ?? [] });
  let found: SubtitleLine[] = [];
  let reportedAt = 0; // The first lines are the most wanted, so they go at once
  let workingSince = performance.now();
  for await (const { lines, scanned } of film?.lines(data.position) ?? []) {
    found.push(...lines);
    const now = performance.now();
    if (now - reportedAt >= REPORT_INTERVAL) {
      post({ lines: found, scanned });
      found = [];
      reportedAt = now;
    }
    if (now - workingSince >= WORK) {
      await new Promise((resolve) => setTimeout(resolve, WORK / 2));
      workingSince = performance.now();
    }
  }
  post({ lines: found, scanned: 1 });
  self.close();
};
