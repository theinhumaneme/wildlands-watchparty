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

  /** All of them, beginning with those that are shown from this time on. */
  from(time: number): SubtitleLine[] {
    const all = [...this.byTrack.keys()].flatMap((track) => this.of(track)).sort((a, b) => a.start - b.start);
    return [...all.filter(({ end }) => end >= time), ...all.filter(({ end }) => end < time)];
  }

  /** What to show at this time, in the order it appears. */
  at(track: number, time: number): string[] {
    const shown: SubtitleLine[] = [];
    // Asked many times a second, so without copying every line of the film
    for (const line of this.byTrack.get(track)?.values() ?? []) {
      if (line.start <= time && time < line.end) {
        shown.push(line);
      }
    }
    return shown.sort((a, b) => a.start - b.start).map(({ text }) => text);
  }
}
