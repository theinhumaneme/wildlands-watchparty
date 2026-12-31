import type { SubtitleLine } from "../../shared/tracks";

/** All subtitle lines known so far. */
export class SubtitleLines {
  private readonly byTrack = new Map<number, Map<string, SubtitleLine>>();

  /** Lines that are already known are ignored, since they're sent again after a reconnection. */
  add(lines: readonly SubtitleLine[]): void {
    for (const line of lines) {
      const known = this.byTrack.get(line.track) ?? new Map<string, SubtitleLine>();
      known.set(`${line.start}|${line.end}|${line.text}`, line);
      this.byTrack.set(line.track, known);
    }
  }

  of(track: number): SubtitleLine[] {
    return [...(this.byTrack.get(track)?.values() ?? [])];
  }

  all(): SubtitleLine[] {
    return [...this.byTrack.keys()].flatMap((track) => this.of(track));
  }

  /** What to show at this time, in the order it appears. */
  at(track: number, time: number): string[] {
    return this.of(track)
      .filter(({ start, end }) => start <= time && time < end)
      .sort((a, b) => a.start - b.start)
      .map(({ text }) => text);
  }
}
