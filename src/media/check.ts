import { ROOM_SIZE } from "../../shared/constants";
import type { SubtitleTrack } from "../../shared/tracks";
import { trackLabel } from "./labels";
import { MatroskaSubtitles, type MatroskaTrack } from "./matroska";
import type { FilmPlayer } from "./player";

/** Upload to count on, in bits per second: 50 Mbps with 20% to spare. */
const UPLOAD = 40_000_000;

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
