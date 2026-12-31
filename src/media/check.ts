import { CustomSource } from "mediabunny";
import { OPENING_LIMIT, OPENING_RANGES, ROOM_SIZE } from "../../shared/constants";
import type { Film } from "../../shared/control";
import type { SubtitleTrack } from "../../shared/tracks";
import { trackLabel } from "./labels";
import { MatroskaSubtitles, type MatroskaTrack } from "./matroska";
import { FilmPlayer } from "./player";

/** Upload to count on, in bits per second: 50 Mbps with 20% to spare. */
const UPLOAD = 40_000_000;
/** Bytes between two reads that aren't worth a separate request. */
const OPENING_GAP = 16 * 1024;

export interface FilmReport {
  /** For example "HEVC, 10-bit, 1920 × 960". */
  video: string;
  /** Average bits per second. */
  bitrate: number;
  audio: string[];
  subtitles: SubtitleTrack[];
  /** How many friends this film suits on an ordinary fast connection. */
  friends: number;
}

/** Which bytes a player reads before it can play this film, or undefined when that's too much to get at once. */
export async function findOpening(file: File, video: HTMLVideoElement): Promise<Film["opening"]> {
  const reads: [number, number][] = [];
  const source = new CustomSource({
    getSize: () => file.size,
    read: (start, end) => {
      reads.push([start, end]);
      return file.slice(start, end).stream();
    },
    prefetchProfile: "none",
  });
  const player = new FilmPlayer({ source, video, onError: () => undefined });
  try {
    await player.check();
  } catch {
    return undefined; // Guests find out by themselves
  } finally {
    player.dispose();
  }
  const ranges: [number, number][] = [];
  for (const [start, end] of reads.sort(([a], [b]) => a - b)) {
    const last = ranges.at(-1);
    if (last && start <= last[1] + OPENING_GAP) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }
  const total = ranges.reduce((sum, [start, end]) => sum + end - start, 0);
  return ranges.length <= OPENING_RANGES && total <= OPENING_LIMIT ? ranges : undefined;
}

/** What's in a film that `player` has already checked. */
export async function describeFilm(file: File, player: FilmPlayer): Promise<FilmReport> {
  const matroska = await MatroskaSubtitles.open(file);
  const bitrate = (file.size * 8) / player.duration;
  return {
    video: await player.describeVideo(),
    bitrate,
    audio: (await player.audioTracks()).map(({ label }) => label),
    subtitles: describeSubtitles(matroska?.tracks ?? []),
    friends: friendsFor(bitrate),
  };
}

export const friendsFor = (bitrate: number): number => Math.min(ROOM_SIZE - 1, Math.floor(UPLOAD / bitrate));

export function describeSubtitles(tracks: MatroskaTrack[]): SubtitleTrack[] {
  return tracks.map(({ number: id, language, name, codec, isSupported }, index) => {
    const format = codec.replace(/^S_(TEXT|HDMV)?\/?/, "").replace("UTF8", "SRT");
    return { id, label: trackLabel(index, language, name, format), isSupported };
  });
}
