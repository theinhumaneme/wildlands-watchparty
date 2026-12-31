import { BlobSource } from "mediabunny";
import { ROOM_SIZE } from "../../shared/constants";
import type { SubtitleTrack } from "../../shared/tracks";
import { testVideo } from "./codec";
import { trackLabel } from "./labels";
import { MatroskaSubtitles, type MatroskaTrack } from "./matroska";
import { FilmPlayer } from "./player";

/** Upload to count on, in bits per second: 50 Mbps with 20% to spare. */
const UPLOAD = 40_000_000;

export interface FilmReport {
  /** For example "HEVC, 10-bit, 1920 × 960". */
  video: string;
  /** In seconds. */
  duration: number;
  /** Average bits per second. */
  bitrate: number;
  audio: string[];
  subtitles: SubtitleTrack[];
  /** How many friends this film suits on an ordinary fast connection. */
  friends: number;
}

/** Looks at a film before a room is made for it. Throws an error for people if it can't be used. */
export async function checkFilm(file: File, video: HTMLVideoElement): Promise<FilmReport> {
  const player = new FilmPlayer({ source: new BlobSource(file), video, onError: () => undefined });
  try {
    await player.check();
    await testVideo(player.videoKind);
    const matroska = await MatroskaSubtitles.open(file);
    const bitrate = (file.size * 8) / player.duration;
    return {
      video: await player.describeVideo(),
      duration: player.duration,
      bitrate,
      audio: (await player.audioTracks()).map(({ label }) => label),
      subtitles: describeSubtitles(matroska?.tracks ?? []),
      friends: friendsFor(bitrate),
    };
  } finally {
    player.stop();
  }
}

export const friendsFor = (bitrate: number): number => Math.min(ROOM_SIZE - 1, Math.floor(UPLOAD / bitrate));

export function describeSubtitles(tracks: MatroskaTrack[]): SubtitleTrack[] {
  return tracks.map(({ number: id, language, name, codec, isSupported }, index) => {
    const format = codec.replace(/^S_(TEXT|HDMV)?\/?/, "").replace("UTF8", "SRT");
    return { id, label: trackLabel(index, language, name, format), isSupported };
  });
}
