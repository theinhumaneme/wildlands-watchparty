/**
 * Reads the subtitles inside MKV files, which Mediabunny can't. It walks from block to block and reads only the
 * headers of those that aren't subtitles. Element names and IDs are from RFC 9559.
 */
import type { SubtitleLine } from "../../shared/tracks";
import { plainAss, plainText } from "./subtitles";

const ID = {
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  Name: 0x536e,
  Language: 0x22b59c,
  LanguageBCP47: 0x22b59d,
  DefaultDuration: 0x23e383,
  ContentEncodings: 0x6d80,
  ContentEncoding: 0x6240,
  ContentEncodingScope: 0x5032,
  ContentCompression: 0x5034,
  ContentCompAlgo: 0x4254,
  ContentCompSettings: 0x4255,
  ContentEncryption: 0x5035,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  BlockDuration: 0x9b,
  Tags: 0x1254c367,
  Chapters: 0x1043a770,
  Attachments: 0x1941a469,
} as const;

/** What can follow a cluster. One of unknown size ends where any of these begins. */
const TOP_LEVEL = new Set<number>([
  ID.Cluster,
  ID.Cues,
  ID.Tags,
  ID.Chapters,
  ID.Attachments,
  ID.SeekHead,
  ID.Info,
  ID.Tracks,
]);
const SUBTITLE_TRACK = 0x11;
const FORMATS: Record<string, (text: string) => string> = {
  "S_TEXT/UTF8": plainText,
  "S_TEXT/ASS": (text) => plainAss(assText(text)),
  "S_TEXT/SSA": (text) => plainAss(assText(text)),
};
/** How much to read at a time. Blocks that end further away than this are skipped without being read. */
const WINDOW = 64 * 1024;
/** Longest subtitle block to believe in. */
const MAX_BLOCK = 1024 * 1024;
/** How long to show a line that doesn't say, in seconds. */
const DEFAULT_LENGTH = 5;
/** Start this far before the wanted position, in seconds, for lines that are already showing there. */
const LEAD = 30;

export interface MatroskaTrack {
  number: number;
  codec: string;
  name: string;
  language: string;
  isSupported: boolean;
}

interface Track extends MatroskaTrack {
  defaultLength: number;
  unpack: (data: Bytes) => Promise<Bytes>;
}

type Bytes = Uint8Array<ArrayBuffer>;

interface Element {
  id: number;
  /** Where its header is. */
  at: number;
  /** Where its contents are. */
  start: number;
  /** Null if the file doesn't say. */
  end: number | null;
}

export class MatroskaSubtitles {
  private buffer: Bytes = new Uint8Array(0);
  private bufferStart = 0;
  private segment!: { start: number; end: number };
  private firstCluster = 0;
  /** Nanoseconds in one unit of the file's timestamps. */
  private scale = 1_000_000;
  private cuesAt?: number;
  private allTracks: Track[] = [];

  private constructor(private readonly file: Blob) {}

  /** Returns null if it isn't a Matroska file. */
  static async open(file: Blob): Promise<MatroskaSubtitles | null> {
    const reader = new MatroskaSubtitles(file);
    for (let at = 0; at < file.size;) {
      const element = await reader.elementAt(at);
      if (element?.id === ID.Segment) {
        reader.segment = { start: element.start, end: Math.min(element.end ?? file.size, file.size) };
        await reader.readHead();
        return reader;
      }
      if (!element?.end) {
        return null;
      }
      at = element.end;
    }
    return null;
  }

  get tracks(): MatroskaTrack[] {
    return this.allTracks.map(({ number, codec, name, language, isSupported }) => ({
      number,
      codec,
      name,
      language,
      isSupported,
    }));
  }

  /** Goes through the whole film once, starting near `position` seconds. Yields what it finds in each cluster. */
  async *lines(position: number): AsyncGenerator<{ lines: SubtitleLine[]; scanned: number }> {
    const tracks = new Map(
      this.allTracks.filter(({ isSupported }) => isSupported).map((track) => [track.number, track]),
    );
    if (tracks.size === 0) {
      return;
    }
    const { end } = this.segment;
    const start = await this.clusterNear(position - LEAD);
    const total = Math.max(end - this.firstCluster, 1);
    let done = 0;
    for (const [from, to] of [
      [start, end],
      [this.firstCluster, start],
    ] as const) {
      for (let at = from; at < to;) {
        const element = await this.elementAt(at);
        if (!element) {
          break; // Damaged, or cut off
        }
        let next = element.end;
        if (element.id === ID.Cluster) {
          const cluster = await this.readCluster(element, tracks);
          next = cluster.end;
          yield { lines: cluster.lines, scanned: Math.min((done + next - from) / total, 1) };
        }
        if (next === null || next <= at) {
          break;
        }
        at = next;
      }
      done += to - from;
    }
  }

  private async readHead(): Promise<void> {
    for await (const element of this.children(this.segment)) {
      if (element.id === ID.Cluster) {
        this.firstCluster = element.at;
        break;
      }
      if (element.end === null) {
        break;
      }
      if (element.id === ID.Info) {
        this.scale = (await this.numbers(element, ID.TimestampScale))[0] ?? this.scale;
      } else if (element.id === ID.Tracks) {
        for await (const entry of this.children(element, ID.TrackEntry)) {
          const track = await this.readTrack(entry);
          if (track) {
            this.allTracks.push(track);
          }
        }
      } else if (element.id === ID.Cues) {
        this.cuesAt = element.at;
      } else if (element.id === ID.SeekHead) {
        for await (const seek of this.children(element, ID.Seek)) {
          const [target] = await this.numbers(seek, ID.SeekID);
          const [at] = await this.numbers(seek, ID.SeekPosition);
          if (target === ID.Cues && at !== undefined) {
            this.cuesAt = this.segment.start + at;
          }
        }
      }
    }
    this.firstCluster ||= this.segment.end;
  }

  private async readTrack(entry: Element): Promise<Track | null> {
    if ((await this.numbers(entry, ID.TrackType))[0] !== SUBTITLE_TRACK) {
      return null;
    }
    const codec = (await this.text(entry, ID.CodecID)) ?? "";
    const unpack = await this.readEncodings(entry);
    return {
      number: (await this.numbers(entry, ID.TrackNumber))[0] ?? 0,
      codec,
      name: (await this.text(entry, ID.Name)) ?? "",
      language: (await this.text(entry, ID.LanguageBCP47)) ?? (await this.text(entry, ID.Language)) ?? "eng",
      isSupported: codec in FORMATS && unpack !== null,
      defaultLength: ((await this.numbers(entry, ID.DefaultDuration))[0] ?? 0) / 1e9 || DEFAULT_LENGTH,
      unpack: unpack ?? (async (data) => data),
    };
  }

  /** How to undo what was done to a track's blocks. Null if that isn't possible here. */
  private async readEncodings(entry: Element): Promise<Track["unpack"] | null> {
    const steps: Track["unpack"][] = [];
    for await (const encodings of this.children(entry, ID.ContentEncodings)) {
      for await (const encoding of this.children(encodings, ID.ContentEncoding)) {
        const [scope = 1] = await this.numbers(encoding, ID.ContentEncodingScope);
        for await (const element of this.children(encoding)) {
          if (element.id === ID.ContentEncryption) {
            return null;
          }
          if (element.id === ID.ContentCompression && (scope & 1) !== 0) {
            const [algorithm = 0] = await this.numbers(element, ID.ContentCompAlgo);
            if (algorithm === 0) {
              steps.unshift(inflate);
            } else if (algorithm === 3) {
              let prefix: Bytes = new Uint8Array(0);
              for await (const settings of this.children(element, ID.ContentCompSettings)) {
                prefix = await this.contents(settings);
              }
              steps.unshift(async (data) => new Uint8Array([...prefix, ...data]));
            } else {
              return null;
            }
          }
        }
      }
    }
    return async (data) => {
      for (const step of steps) {
        data = await step(data);
      }
      return data;
    };
  }

  /** The last cluster the film's index lists at or before `position` seconds, or the first one. */
  private async clusterNear(position: number): Promise<number> {
    const cues = position > 0 && this.cuesAt !== undefined ? await this.elementAt(this.cuesAt) : null;
    let best = this.firstCluster;
    if (cues?.id === ID.Cues && cues.end !== null) {
      for await (const point of this.children(cues, ID.CuePoint)) {
        const [time = 0] = await this.numbers(point, ID.CueTime);
        if ((time * this.scale) / 1e9 > position) {
          break;
        }
        for await (const positions of this.children(point, ID.CueTrackPositions)) {
          const [at] = await this.numbers(positions, ID.CueClusterPosition);
          best = at === undefined ? best : this.segment.start + at;
        }
      }
    }
    return best >= this.firstCluster && (await this.elementAt(best))?.id === ID.Cluster ? best : this.firstCluster;
  }

  private async readCluster(
    cluster: Element,
    tracks: Map<number, Track>,
  ): Promise<{ lines: SubtitleLine[]; end: number }> {
    const lines: SubtitleLine[] = [];
    let time = 0;
    let at = cluster.start;
    const end = cluster.end ?? this.segment.end;
    while (at < end) {
      const element = await this.elementAt(at);
      if (!element?.end || (cluster.end === null && TOP_LEVEL.has(element.id))) {
        break;
      }
      if (element.id === ID.Timestamp) {
        time = toNumber(await this.contents(element));
      } else if (element.id === ID.SimpleBlock) {
        lines.push(...(await this.readBlock(element, time, undefined, tracks)));
      } else if (element.id === ID.BlockGroup) {
        const [length] = await this.numbers(element, ID.BlockDuration);
        for await (const block of this.children(element, ID.Block)) {
          lines.push(...(await this.readBlock(block, time, length, tracks)));
        }
      }
      at = element.end;
    }
    return { lines, end: cluster.end ?? at };
  }

  private async readBlock(
    { start, end }: Element,
    clusterTime: number,
    length: number | undefined,
    tracks: Map<number, Track>,
  ): Promise<SubtitleLine[]> {
    const head = await this.read(start, 12);
    const number = readVint(head, 0);
    const track = number && tracks.get(number.value);
    if (!track || end! - start > MAX_BLOCK) {
      return [];
    }
    const view = new DataView(head.buffer, head.byteOffset + number.length);
    const isLaced = (view.getUint8(2) & 0x06) !== 0; // Several frames in one block, which subtitles never use
    if (isLaced) {
      return [];
    }
    const seconds = (units: number) => (units * this.scale) / 1e9;
    const from = seconds(clusterTime + view.getInt16(0));
    try {
      const data = await track.unpack(
        (await this.read(start + number.length + 3, end! - start - number.length - 3)).slice(),
      );
      const text = FORMATS[track.codec]!(new TextDecoder().decode(data).replace(/\0+$/, ""));
      const to = from + (length === undefined ? track.defaultLength : seconds(length));
      return text ? [{ track: track.number, start: from, end: to, text }] : [];
    } catch {
      return []; // Damaged
    }
  }

  private async *children(parent: { start: number; end: number | null }, id?: number): AsyncGenerator<Element> {
    for (let at = parent.start; at < (parent.end ?? 0);) {
      const element = await this.elementAt(at);
      if (!element) {
        return;
      }
      if (id === undefined || element.id === id) {
        yield element;
      }
      if (element.end === null) {
        return;
      }
      at = element.end;
    }
  }

  private async numbers(parent: Element, id: number): Promise<number[]> {
    const found: number[] = [];
    for await (const element of this.children(parent, id)) {
      found.push(toNumber(await this.contents(element)));
    }
    return found;
  }

  private async text(parent: Element, id: number): Promise<string | undefined> {
    for await (const element of this.children(parent, id)) {
      return new TextDecoder().decode(await this.contents(element)).replace(/\0+$/, "");
    }
    return undefined;
  }

  private async contents({ start, end }: Element): Promise<Bytes> {
    return (await this.read(start, Math.min((end ?? start) - start, MAX_BLOCK))).slice();
  }

  private async elementAt(at: number): Promise<Element | null> {
    const head = await this.read(at, 12);
    const id = readVint(head, 0, true);
    const size = id && readVint(head, id.length);
    if (!size || id.length > 4) {
      return null;
    }
    const start = at + id.length + size.length;
    return { id: id.value, at, start, end: size.isUnknown ? null : start + size.value };
  }

  /** Up to `length` bytes, fewer at the end of the file. Valid until the next call. */
  private async read(start: number, length: number): Promise<Bytes> {
    const end = Math.min(start + length, this.file.size);
    if (start < this.bufferStart || end > this.bufferStart + this.buffer.length) {
      const until = Math.max(end, start + WINDOW);
      this.buffer = new Uint8Array(await this.file.slice(start, until).arrayBuffer());
      this.bufferStart = start;
    }
    return this.buffer.subarray(start - this.bufferStart, end - this.bufferStart);
  }
}

/** Reads a number of variable length. IDs keep the bit that marks their length. */
function readVint(bytes: Uint8Array, at: number, keepMarker = false) {
  const first = bytes[at];
  if (!first) {
    return null; // Past the end, or longer than 8 bytes
  }
  const length = Math.clz32(first) - 23;
  if (at + length > bytes.length) {
    return null;
  }
  const marker = 0x80 >> (length - 1);
  let value = keepMarker ? first : first - marker;
  let isUnknown = first - marker === marker - 1;
  for (let i = 1; i < length; i++) {
    const byte = bytes[at + i]!;
    value = value * 256 + byte;
    isUnknown &&= byte === 0xff;
  }
  return { value, length, isUnknown };
}

const toNumber = (bytes: Uint8Array): number => bytes.reduce((value, byte) => value * 256 + byte, 0);

/** More than any subtitle, even one with pictures. A few kilobytes can be made to unpack to gigabytes. */
const INFLATED_MAX = 4 * 1024 * 1024;

/** Returns nothing if it's far too large to be real. */
async function inflate(data: Bytes): Promise<Bytes> {
  let size = 0;
  const parts: Bytes[] = [];
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > INFLATED_MAX) {
      void reader.cancel();
      return new Uint8Array();
    }
    parts.push(next.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** In MKV, an ASS line is: ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text. */
const assText = (line: string): string => line.split(",").slice(8).join(",");
