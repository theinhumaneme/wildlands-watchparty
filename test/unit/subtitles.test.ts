import { execFileSync } from "node:child_process";
import { openAsBlob } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { SubtitleLine } from "../../shared/tracks";
import { MatroskaSubtitles } from "../../src/media/matroska";
import { parseSubtitleFile, plainAss, plainText } from "../../src/media/subtitles";

const encode = (text: string) => new TextEncoder().encode(text);
const parse = (name: string, text: string | Uint8Array<ArrayBuffer>) =>
  parseSubtitleFile(name, (typeof text === "string" ? encode(text) : text).buffer as ArrayBuffer);

async function readAll(file: Blob, position = 0) {
  const film = (await MatroskaSubtitles.open(file))!;
  const lines: SubtitleLine[] = [];
  const progress: number[] = [];
  for await (const part of film.lines(position)) {
    lines.push(...part.lines);
    progress.push(part.scanned);
  }
  return { tracks: film.tracks, lines, progress };
}

describe("subtitle files", () => {
  it("reads SRT, with tags removed", () => {
    const srt =
      "\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\n{\\an8}there\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000 X1:0\r\n1 < 2 & 3 > 2\r\n";
    expect(parse("a.srt", srt)).toEqual([
      { start: 1.5, end: 3, text: "Hello\nthere" },
      { start: 3600, end: 3601, text: "1 < 2 & 3 > 2" },
    ]);
  });

  it("reads WebVTT, with settings, notes and short times", () => {
    const vtt =
      "WEBVTT\n\nNOTE not shown\n\nSTYLE\n::cue {}\n\nintro\n00:01.000 --> 00:02.000 line:0 align:start\n<v Sam>Tom &amp; <00:01.500><c.loud>Jo</c></v>\n";
    expect(parse("a.vtt", vtt)).toEqual([{ start: 1, end: 2, text: "Tom & Jo" }]);
  });

  it("reads ASS by its own column order, with codes removed and commas kept", () => {
    const ass =
      "[Script Info]\nTitle: x\n\n[Events]\nFormat: Start, End, Style, Text\nComment: 0:00:00.00,0:00:01.00,D,no\nDialogue: 0:00:01.25,0:00:02.50,D,{\\b1}Well,{\\b0} yes\\Nand no\nDialogue: 0:00:03.00,0:00:04.00,D,{\\p1}m 0 0 l 1 1{\\p0}\n";
    expect(parse("a.ass", ass)).toEqual([{ start: 1.25, end: 2.5, text: "Well, yes\nand no" }]);
  });

  it("falls back to Windows-1252", () => {
    const bytes = new Uint8Array([...encode("1\n00:00:01,000 --> 00:00:02,000\ncaf"), 0xe9, 0x0a]);
    expect(parse("a.srt", bytes)).toEqual([{ start: 1, end: 2, text: "café" }]);
    expect(parse("a.srt", "1\n00:00:01,000 --> 00:00:02,000\ncafé\n")[0]!.text).toBe("café");
  });

  it("finds nothing in a file that isn't subtitles", () => {
    expect(parse("a.srt", "just some text\n\n--> no")).toEqual([]);
    expect(parse("a.ass", "")).toEqual([]);
  });

  it("keeps what only looks like markup", () => {
    expect(plainText("I <3 you {really}")).toBe("I <3 you {really}");
    expect(plainAss("a\\hb\\nc")).toBe("a\u00a0b c");
  });
});

describe("subtitles inside MKV", () => {
  it.each([
    ["SRT", 0],
    ["ASS", 1],
  ])("match what ffmpeg extracts (%s)", async (_format, index) => {
    const path = fileURLToPath(new URL("../fixtures/media/h264-two-audio-subs.mkv", import.meta.url));
    const srt = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-map", `0:s:${index}`, "-f", "srt", "-"]);
    const expected = parse("a.srt", new Uint8Array(srt));
    const { tracks, lines, progress } = await readAll(await openAsBlob(path));
    expect(tracks.map(({ codec, language, isSupported }) => [codec, language, isSupported])).toEqual([
      ["S_TEXT/UTF8", "eng", true],
      ["S_TEXT/ASS", "jpn", true],
    ]);
    const own = lines
      .filter(({ track }) => track === tracks[index]!.number)
      .map(({ start, end, text }) => ({ start, end, text }));
    expect(expected.length).toBe(24);
    expect(own).toEqual(expected);
    expect(progress.at(-1)).toBeGreaterThan(0.99); // The index comes after the last cluster
    expect(progress).toEqual(progress.toSorted((a, b) => a - b));
  });

  it("start near the wanted position, and still find every line once", async () => {
    const path = fileURLToPath(new URL("../fixtures/media/h264-two-audio-subs.mkv", import.meta.url));
    const file = await openAsBlob(path);
    const fromStart = await readAll(file);
    const { lines } = await readAll(file, 100);
    expect(lines[0]!.start).toBeGreaterThan(55);
    expect(lines[0]!.start).toBeLessThanOrEqual(75);
    const inOrder = (all: SubtitleLine[]) => all.toSorted((a, b) => a.start - b.start || a.track - b.track);
    expect(inOrder(lines)).toEqual(inOrder(fromStart.lines));
  });

  // The rest are made by hand, because ffmpeg can't write them
  const bytes = (...parts: (number | string | Uint8Array)[]) =>
    new Uint8Array(
      parts.flatMap((part) =>
        typeof part === "number" ? [part] : [...(typeof part === "string" ? encode(part) : part)],
      ),
    );
  const size = (length: number) => bytes(0x40 | (length >> 8), length & 255);
  const element = (id: number[], ...parts: (number | string | Uint8Array)[]) => {
    const contents = bytes(...parts);
    return bytes(...id, size(contents.length), contents);
  };
  const track = (number: number, codec: string, ...more: Uint8Array[]) =>
    element([0xae], element([0xd7], number), element([0x83], 0x11), element([0x86], codec), ...more);
  const compression = (...parts: Uint8Array[]) =>
    element([0x6d, 0x80], element([0x62, 0x40], element([0x50, 0x34], ...parts)));
  const group = (number: number, time: number, length: number, data: string | Uint8Array) =>
    element(
      [0xa0],
      element([0xa1], 0x80 | number, time >> 8, time & 255, 0, data),
      element([0x9b], length >> 8, length & 255),
    );
  const simple = (number: number, time: number, data: string) =>
    element([0xa3], 0x80 | number, time >> 8, time & 255, 0x80, data);
  const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
  const UNKNOWN_SIZE = bytes(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff);
  const film = (tracks: Uint8Array[], ...rest: Uint8Array[]) =>
    new Blob([
      element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], "matroska")) as BlobPart,
      bytes(0x18, 0x53, 0x80, 0x67, UNKNOWN_SIZE) as BlobPart,
      element([0x16, 0x54, 0xae, 0x6b], ...tracks) as BlobPart,
      ...(rest as BlobPart[]),
    ]);

  it("can be compressed, or missing the bytes they all start with", async () => {
    const { lines } = await readAll(
      film(
        [
          track(1, "S_TEXT/UTF8", compression()),
          track(2, "S_TEXT/UTF8", compression(element([0x42, 0x54], 3), element([0x42, 0x55], "Sam: "))),
        ],
        element(
          CLUSTER,
          element([0xe7], 10),
          group(1, 5, 500, deflateSync("Zipped")),
          group(2, 6, 500, "hello\r\nthere"),
        ),
      ),
    );
    expect(lines).toEqual([
      { track: 1, start: 0.015, end: 0.515, text: "Zipped" },
      { track: 2, start: 0.016, end: 0.516, text: "Sam: hello\nthere" },
    ]);
  });

  it("are left out if they unpack to far more than any subtitle", async () => {
    const huge = deflateSync(Buffer.alloc(12 * 1024 * 1024, "a"));
    const { lines } = await readAll(
      film(
        [track(1, "S_TEXT/UTF8", compression())],
        element(CLUSTER, element([0xe7], 10), group(1, 5, 500, huge), group(1, 600, 500, deflateSync("After"))),
      ),
    );
    expect(lines.map(({ text }) => text).filter(Boolean)).toEqual(["After"]);
  });

  it("can be in clusters of unknown size, and in simple blocks", async () => {
    const cluster = (time: number, ...parts: Uint8Array[]) =>
      bytes(...CLUSTER, UNKNOWN_SIZE, element([0xe7], time >> 8, time & 255), ...parts);
    const { lines, progress } = await readAll(
      film(
        [track(1, "S_TEXT/SSA")],
        cluster(1000, simple(1, 0, "0,0,D,,0,0,0,,One, two")),
        cluster(2000, group(1, 0, 100, "1,0,D,,0,0,0,,Three")),
      ),
    );
    expect(lines).toEqual([
      { track: 1, start: 1, end: 6, text: "One, two" },
      { track: 1, start: 2, end: 2.1, text: "Three" },
    ]);
    expect(progress.length).toBe(2);
  });

  it("lists tracks it can't show as unsupported", async () => {
    const encrypted = element([0x6d, 0x80], element([0x62, 0x40], element([0x50, 0x35], 0)));
    const { tracks, lines } = await readAll(
      film(
        [
          track(1, "S_HDMV/PGS"),
          track(2, "S_VOBSUB"),
          track(3, "S_TEXT/UTF8", encrypted),
          track(4, "S_TEXT/UTF8", element([0x53, 0x6e], "Signs")),
        ],
        element(CLUSTER, element([0xe7], 0), group(1, 0, 100, "picture"), group(4, 0, 100, "Exit")),
      ),
    );
    expect(tracks.map(({ codec, name, isSupported }) => [codec, name, isSupported])).toEqual([
      ["S_HDMV/PGS", "", false],
      ["S_VOBSUB", "", false],
      ["S_TEXT/UTF8", "", false],
      ["S_TEXT/UTF8", "Signs", true],
    ]);
    expect(lines.map(({ text }) => text)).toEqual(["Exit"]);
  });

  it("survive damage, and aren't looked for in other files", async () => {
    const good = element(CLUSTER, element([0xe7], 0), group(1, 0, 100, "Fine"));
    const { lines } = await readAll(
      film(
        [track(1, "S_TEXT/UTF8", compression())],
        element(CLUSTER, group(1, 0, 9, "not zipped")),
        good.subarray(0, 12),
        bytes(0, 0, 0),
      ),
    );
    expect(lines).toEqual([]);
    expect(await MatroskaSubtitles.open(new Blob(["just text"]))).toBeNull();
    expect(await MatroskaSubtitles.open(new Blob([]))).toBeNull();
  });
});
