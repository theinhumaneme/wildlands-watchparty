import { SUBTITLE_LINE_MAX } from "../../shared/constants";
import type { SubtitleLine } from "../../shared/tracks";

type Line = Omit<SubtitleLine, "track">;

/** Reads a subtitle file. Returns no lines if it isn't one. */
export function parseSubtitleFile(name: string, bytes: ArrayBuffer): Line[] {
  const text = withPlainBreaks(decode(bytes));
  return /\.(ass|ssa)$/i.test(name) ? parseAss(text) : parseTimed(text);
}

const withPlainBreaks = (text: string): string => text.replace(/\r\n?/g, "\n");

/** Older files are often in Windows-1252, which never fails to decode, so that comes second. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const TIMING = /^\s*((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)/;

/** SRT and WebVTT: a line with two times, followed by text up to an empty line. */
function parseTimed(text: string): Line[] {
  const found: Line[] = [];
  const rows = text.split("\n");
  for (let i = 0; i < rows.length; i++) {
    const timing = TIMING.exec(rows[i]!);
    if (timing) {
      const words: string[] = [];
      while (rows[i + 1]?.trim()) {
        words.push(rows[++i]!);
      }
      add(found, timing[1]!, timing[2]!, plainText(words.join("\n")));
    }
  }
  return found;
}

function parseAss(text: string): Line[] {
  const found: Line[] = [];
  let columns: string[] = [];
  let isInEvents = false;
  for (const row of text.split("\n")) {
    const [, key = "", value = ""] = /^\s*(\w+)\s*:\s*(.*)$/.exec(row) ?? [];
    if (row.trim().startsWith("[")) {
      isInEvents = row.trim().toLowerCase() === "[events]";
    } else if (isInEvents && key === "Format") {
      columns = value.split(",").map((column) => column.trim().toLowerCase());
    } else if (isInEvents && key === "Dialogue" && columns.length > 0) {
      const values = value.split(",");
      const last = columns.length - 1; // The text, which may have commas in it
      const field = (column: string) => values[columns.indexOf(column)] ?? "";
      add(found, field("start"), field("end"), plainAss(values.slice(last).join(",")));
    }
  }
  return found;
}

function add(lines: Line[], start: string, end: string, text: string): void {
  const line = { start: seconds(start), end: seconds(end), text };
  if (line.text && line.end > line.start) {
    lines.push(line);
  }
}

const seconds = (time: string): number =>
  time
    .trim()
    .replace(",", ".")
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);

/** Text without the tags and codes that SRT and WebVTT files use for looks. */
export function plainText(text: string): string {
  return withPlainBreaks(text)
    .replace(/<\/?[a-z][^<>]*>|<\d[\d:.]*>/gi, "")
    .replace(/\{\\[^{}]*\}/g, "")
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, name: string) => ENTITIES[name]!)
    .trim()
    .slice(0, SUBTITLE_LINE_MAX);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", lrm: "", rlm: "" };

/** The words of an ASS line, without its codes. Shapes drawn with text come out empty. */
export function plainAss(text: string): string {
  if (/\{[^{}]*\\p[1-9]/.test(text)) {
    return "";
  }
  return withPlainBreaks(text)
    .replace(/\{[^{}]*\}/g, "")
    .replace(/\\N/g, "\n")
    .replace(/\\n/g, " ")
    .replace(/\\h/g, "\u00a0")
    .trim()
    .slice(0, SUBTITLE_LINE_MAX);
}
