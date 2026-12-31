import type { SubtitleLine } from "../../shared/tracks";
import type { MatroskaTrack } from "./matroska";
import type { FromScanner } from "./subtitles.worker";

/** Looks for subtitles in the film in the background, starting near `position`. Returns a function that stops it. */
export function scanSubtitles(
  file: File,
  position: number,
  onTracks: (tracks: MatroskaTrack[]) => void,
  onLines: (lines: SubtitleLine[], scanned: number) => void,
): () => void {
  const worker = new Worker(new URL("./subtitles.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<FromScanner>) =>
    "tracks" in data ? onTracks(data.tracks) : onLines(data.lines, data.scanned);
  worker.onerror = (event) => console.error("[subtitles] could not search the film", event.message);
  worker.postMessage({ file, position });
  return () => worker.terminate();
}
