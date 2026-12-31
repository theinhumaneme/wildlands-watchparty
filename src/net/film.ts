/*
 * Adapted from howardchung/watchparty, src/utils/p2pRangeShare.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 *
 * Changed: streaming reads, cancellation, request limits and binary error replies.
 */
import type { Bytes } from "../../shared/bytes";
import {
  FETCHING_INTERVAL,
  FETCHING_LIMIT,
  FILM_CHUNK,
  FILM_HIGH_WATER,
  FILM_LOW_WATER,
  FILM_MAX_OPEN,
  FILM_MAX_OPEN_GUEST,
  FILM_MAX_REQUEST,
} from "../../shared/constants";
import { either, integer, object, parseJson, string, type Check } from "../../shared/validate";

/** `r` is the request ID and `end` is exclusive. Replies are binary frames, see `frame`. */
export type FilmRequest = { r: number; film: string; start: number; end: number } | { cancel: number };

const HEADER_BYTES = 8;
const FLAG_LAST = 1;
const FLAG_ERROR = 2;
/** How much of the file to read from disk at a time. */
const DISK_READ = 1024 * 1024;

/** A reply: uint32 request ID, uint32 flags, then up to `FILM_CHUNK` bytes of film. */
function frame(id: number, flags: number, data = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEADER_BYTES + data.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, id);
  view.setUint32(4, flags);
  bytes.set(data, HEADER_BYTES);
  return bytes;
}

const requestId: Check<number> = (value): value is number => integer(value) && value <= 0xffffffff;

const isFilmRequest: Check<FilmRequest> = either(
  object({ cancel: requestId }),
  object({ r: requestId, film: string(64), start: integer, end: integer }),
);

export const parseFilmRequest = (data: unknown): FilmRequest | null => parseJson(data, isFilmRequest, 1000);

/** Film that can be passed on, from a file or from pieces. */
export interface Servable {
  size: number;
  /** `signal` says that the bytes aren't needed any more. */
  bytes: (start: number, end: number, signal: AbortSignal) => Promise<Bytes>;
}

export const servableFile = (file: Blob): Servable => ({
  size: file.size,
  bytes: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
});

/** Answers one guest's film requests, in the order they arrive. */
export function serveFilm(
  channel: RTCDataChannel,
  current: () => { film: { filmId: string }; source: Servable } | undefined,
  /** Called with the size of everything that is sent. */
  onSent: (bytes: number) => void = () => undefined,
  /** How much can be asked for at once, and what's open over all of this guest's connections. */
  { largest = FILM_MAX_REQUEST, all = { open: 0 } }: { largest?: number; all?: { open: number } } = {},
): void {
  /** What's asked for and not sent or canceled yet. */
  const open = new Map<number, Reply>();
  let queue = Promise.resolve();
  channel.bufferedAmountLowThreshold = FILM_LOW_WATER;

  interface Reply {
    r: number;
    source: Servable;
    start: number;
    end: number;
    abort: AbortController;
    /** The start of it, until it's sent or canceled, so that no film is held for nothing. */
    first?: Promise<Bytes> | undefined;
    /** Makes room for another request. */
    release: () => void;
  }
  const reply = async (asked: Reply) => {
    const { r, source, start, end, abort } = asked;
    const wanted = () => open.get(r) === asked && channel.readyState === "open";
    for (let position = start; position < end && wanted(); position += DISK_READ) {
      const blockEnd = Math.min(position + DISK_READ, end);
      const block = await (position === start ? asked.first! : source.bytes(position, blockEnd, abort.signal));
      asked.first = undefined;
      for (let offset = 0; offset < block.byteLength; offset += FILM_CHUNK) {
        await drained(channel);
        if (!wanted()) {
          return;
        }
        const data = block.subarray(offset, offset + FILM_CHUNK);
        const last = position + offset + data.byteLength === end;
        channel.send(frame(r, last ? FLAG_LAST : 0, data));
        onSent(data.byteLength);
      }
    }
  };

  channel.addEventListener("message", ({ data }) => {
    const request = parseFilmRequest(data);
    if (!request) {
      return;
    }
    if ("cancel" in request) {
      const asked = open.get(request.cancel);
      if (asked) {
        asked.abort.abort();
        asked.first?.then(asked.release, asked.release);
        asked.first = undefined;
        open.delete(request.cancel);
      }
      return;
    }
    const { r, start } = request;
    const { film, source } = current() ?? {};
    const end = Math.min(request.end, start + largest, source?.size ?? 0);
    const isTooMuch = open.size >= FILM_MAX_OPEN || all.open >= FILM_MAX_OPEN_GUEST;
    if (!source || request.film !== film?.filmId || start >= end || isTooMuch || open.has(r)) {
      channel.send(frame(r, FLAG_ERROR));
      return;
    }
    const abort = new AbortController();
    // Several can be on their way at once, but they're sent in order
    const first = source.bytes(start, Math.min(start + DISK_READ, end), abort.signal);
    let isHeld = true;
    const release = () => {
      all.open -= isHeld ? 1 : 0;
      isHeld = false;
    };
    const asked: Reply = { r, source, start, end, abort, first, release };
    open.set(r, asked);
    all.open++;
    first.catch(() => undefined); // Reported below
    // Someone passing the film on may have to get it first, which is no reason to give up on them
    let ticks = 0;
    const timer = setInterval(() => {
      if (channel.readyState === "open" && ++ticks * FETCHING_INTERVAL < FETCHING_LIMIT) {
        channel.send(frame(r, 0));
      }
    }, FETCHING_INTERVAL);
    const stopTelling = () => clearInterval(timer);
    first.then(stopTelling, stopTelling);
    queue = queue
      .then(() => reply(asked))
      .catch((error: unknown) => {
        if (abort.signal.aborted) {
          return;
        }
        console.warn("[film] could not pass on a part of the film", error);
        if (channel.readyState === "open") {
          channel.send(frame(r, FLAG_ERROR));
        }
      })
      .finally(() => {
        release();
        if (open.get(r) === asked) {
          open.delete(r);
        }
      });
  });
}

/** Waits until there's little enough waiting to be sent. */
export function drained(channel: RTCDataChannel, limit = FILM_HIGH_WATER): Promise<void> {
  if (channel.readyState !== "open" || channel.bufferedAmount <= limit) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      channel.removeEventListener("bufferedamountlow", done);
      channel.removeEventListener("close", done);
      resolve();
    };
    channel.addEventListener("bufferedamountlow", done);
    channel.addEventListener("close", done);
  });
}

interface OpenRead {
  id: number;
  controller: ReadableStreamDefaultController<Uint8Array>;
  position: number;
  end: number;
  /** End of the request in flight. A long read is made of several requests. */
  requestEnd: number;
}

/** Shared, so that an answer about an earlier film can't be mistaken for one about this film. */
let nextId = 0;

/** Reads the film from one other person. Reads outlive a lost connection: the next one asks for the bytes still missing. */
export class FilmReader {
  private readonly reads = new Map<number, OpenRead>();
  private channel?: RTCDataChannel;
  /** Film bytes that have arrived so far, and when the last ones did. */
  received = 0;
  heardAt = -Infinity;

  constructor(
    private readonly filmId: string,
    readonly size: number,
  ) {}

  /** Uses this open channel from now on. */
  attach(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.addEventListener("message", ({ data }) => {
      if (channel === this.channel) {
        this.receive(data);
      }
    });
    for (const read of [...this.reads.values()]) {
      this.reads.delete(read.id);
      this.request(read);
    }
  }

  /** Streams the bytes from `start` up to, but not including, `end`. */
  read(start: number, end: number): ReadableStream<Uint8Array> {
    let read: OpenRead;
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        read = { id: -1, controller, position: start, end, requestEnd: start };
        this.request(read);
      },
      cancel: () => this.cancel(read),
    });
  }

  /** Drops every open read, because a seek made them useless. */
  cancelAll(): void {
    for (const read of [...this.reads.values()]) {
      this.cancel(read);
      read.controller.error(new DOMException("Read canceled", "AbortError"));
    }
  }

  private request(read: OpenRead): void {
    read.id = nextId++;
    // Messages don't say which part they hold, so where they can overtake each other, every answer has to fit in one
    const limit = this.channel?.ordered === false ? FILM_CHUNK : FILM_MAX_REQUEST;
    read.requestEnd = Math.min(read.position + limit, read.end);
    this.reads.set(read.id, read);
    this.send({ r: read.id, film: this.filmId, start: read.position, end: read.requestEnd });
  }

  private cancel({ id }: OpenRead): void {
    if (this.reads.delete(id)) {
      this.send({ cancel: id });
    }
  }

  private send(request: FilmRequest): void {
    if (this.channel?.readyState === "open") {
      this.channel.send(JSON.stringify(request));
    }
  }

  private receive(data: unknown): void {
    if (!(data instanceof ArrayBuffer) || data.byteLength < HEADER_BYTES) {
      return;
    }
    const view = new DataView(data);
    const id = view.getUint32(0);
    const flags = view.getUint32(4);
    const read = this.reads.get(id);
    this.received += data.byteLength - HEADER_BYTES;
    this.heardAt = performance.now();
    if (!read) {
      return; // Canceled while this was on its way
    }
    const bytes = new Uint8Array(data, HEADER_BYTES);
    const failed = (flags & FLAG_ERROR) !== 0 || read.position + bytes.byteLength > read.requestEnd;
    if (failed) {
      this.reads.delete(id);
      read.controller.error(new Error("This part of the film could not be sent"));
      return;
    }
    if (bytes.byteLength > 0) {
      read.position += bytes.byteLength;
      read.controller.enqueue(bytes);
    }
    if ((flags & FLAG_LAST) !== 0) {
      this.reads.delete(id);
      if (read.position < read.end) {
        this.request(read);
      } else {
        read.controller.close();
      }
    }
  }
}

/** Everything in a stream, unless it ends early or isn't needed any more. */
export async function collect(stream: ReadableStream<Uint8Array>, size: number, signal: AbortSignal): Promise<Bytes> {
  const reader = stream.getReader();
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const piece = new Uint8Array(size);
    let filled = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      piece.set(value, filled);
      filled += value.byteLength;
    }
    if (filled !== size) {
      throw new Error("A part of the film is missing");
    }
    return piece;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
