import { CUES_BATCH_BYTES, SUBTITLE_LINE_MAX, TUNING } from "./constants";
import { utf8 } from "./bytes";
import { array, boolean, either, integer, literal, number, object, string, type Check } from "./validate";

export interface AudioTrack {
  id: number;
  label: string;
}

export interface SubtitleTrack extends AudioTrack {
  /** Whether it can be shown. Those that can't are listed all the same. */
  isSupported: boolean;
}

/** Explained at `TUNING`. */
export type Tuning = Record<keyof typeof TUNING, number>;
/** What someone changed for themselves. The rest follows the host. */
export type OwnTuning = { [K in keyof Tuning]?: number | undefined };

export const USUAL_TUNING: Tuning = {
  audioDelay: TUNING.audioDelay.start,
  subtitleDelay: TUNING.subtitleDelay.start,
  subtitleSize: TUNING.subtitleSize.start,
  subtitlePosition: TUNING.subtitlePosition.start,
};
/** Delays belong to one film. The other settings stay for the next one. */
export const NO_DELAYS = { audioDelay: USUAL_TUNING.audioDelay, subtitleDelay: USUAL_TUNING.subtitleDelay };

export const tuned = (own: OwnTuning, host: Tuning): Tuning => ({
  audioDelay: own.audioDelay ?? host.audioDelay,
  subtitleDelay: own.subtitleDelay ?? host.subtitleDelay,
  subtitleSize: own.subtitleSize ?? host.subtitleSize,
  subtitlePosition: own.subtitlePosition ?? host.subtitlePosition,
});

/** The film's tracks and which ones the host uses. Everyone gets the host's unless they choose their own. */
export interface Tracks {
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
  hostAudio: number | null;
  hostSubtitles: number | null;
  hostTuning: Tuning;
}

/** Someone's own setting. Null means none, which only makes sense for subtitles. */
export type Choice = "host" | number | null;

export interface SubtitleLine {
  track: number;
  /** In seconds. */
  start: number;
  end: number;
  text: string;
}

export const chosen = (choice: Choice, host: number | null): number | null => (choice === "host" ? host : choice);

const label = string(300);
const idOrNone: Check<number | null> = either(integer, literal(null));

const within =
  ({ min, max }: { min: number; max: number }): Check<number> =>
  (value): value is number =>
    number(value) && value >= min && value <= max;

export const isTracks: Check<Tracks> = object({
  audio: array(object({ id: integer, label }), 100),
  subtitles: array(object({ id: integer, label, isSupported: boolean }), 200),
  hostAudio: idOrNone,
  hostSubtitles: idOrNone,
  hostTuning: object({
    audioDelay: within(TUNING.audioDelay),
    subtitleDelay: within(TUNING.subtitleDelay),
    subtitleSize: within(TUNING.subtitleSize),
    subtitlePosition: within(TUNING.subtitlePosition),
  }),
});

export const isSubtitleLines: Check<SubtitleLine[]> = array(
  object({ track: integer, start: number, end: number, text: string(SUBTITLE_LINE_MAX) }),
  5000,
);

/** Splits a list so that each part stays under the message size limit as JSON. */
export function inBatches<T>(items: readonly T[], maxBytes = CUES_BATCH_BYTES): T[][] {
  const batches: T[][] = [];
  let size = Infinity;
  for (const item of items) {
    const bytes = utf8(JSON.stringify(item)).length + 1;
    if (size + bytes > maxBytes) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(item);
    size += bytes;
  }
  return batches;
}
