/*
 * Adapted from howardchung/watchparty, src/utils/p2pRangeShare.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 *
 * Changed: streaming reads, cancellation, request limits and binary error replies.
 */
import { FILM_CHUNK, FILM_HIGH_WATER, FILM_LOW_WATER, FILM_MAX_OPEN, FILM_MAX_REQUEST } from "../../shared/constants";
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

/** Answers one guest's film requests from the host's file, in the order they arrive. */
export function serveFilm(
  channel: RTCDataChannel,
  current: () => { film: { filmId: string }; file: Blob } | undefined,
): void {
  const open = new Set<number>();
  let queue = Promise.resolve();
  channel.bufferedAmountLowThreshold = FILM_LOW_WATER;

  const reply = async ({ r, file, start, end }: { r: number; file: Blob; start: number; end: number }) => {
    const wanted = () => open.has(r) && channel.readyState === "open";
    for (let position = start; position < end && wanted(); position += DISK_READ) {
      const blockEnd = Math.min(position + DISK_READ, end);
      const block = new Uint8Array(await file.slice(position, blockEnd).arrayBuffer());
      for (let offset = 0; offset < block.byteLength; offset += FILM_CHUNK) {
        await drained(channel);
        if (!wanted()) {
          return;
        }
        const data = block.subarray(offset, offset + FILM_CHUNK);
        const last = position + offset + data.byteLength === end;
        channel.send(frame(r, last ? FLAG_LAST : 0, data));
      }
    }
  };

  channel.addEventListener("message", ({ data }) => {
    const request = parseFilmRequest(data);
    if (!request) {
      return;
    }
    if ("cancel" in request) {
      open.delete(request.cancel);
      return;
    }
    const { r, start } = request;
    const { film, file } = current() ?? {};
    const end = Math.min(request.end, start + FILM_MAX_REQUEST, file?.size ?? 0);
    if (!file || request.film !== film?.filmId || start >= end || open.size >= FILM_MAX_OPEN || open.has(r)) {
      channel.send(frame(r, FLAG_ERROR));
      return;
    }
    open.add(r);
    queue = queue
      .then(() => reply({ r, file, start, end }))
      .catch((error: unknown) => {
        console.error("[film] could not read the file", error);
        if (channel.readyState === "open") {
          channel.send(frame(r, FLAG_ERROR));
        }
      })
      .finally(() => open.delete(r));
  });
}

/** Waits until there's little enough waiting to be sent. */
export function drained(channel: RTCDataChannel): Promise<void> {
  if (channel.readyState !== "open" || channel.bufferedAmount <= FILM_HIGH_WATER) {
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

/** Reads the host's film. Reads outlive a lost connection: the next one asks for the bytes still missing. */
export class FilmReader {
  private readonly reads = new Map<number, OpenRead>();
  private channel?: RTCDataChannel;
  private nextId = 0;
  /** Film bytes that have arrived so far. */
  received = 0;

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
    read.id = this.nextId++;
    read.requestEnd = Math.min(read.position + FILM_MAX_REQUEST, read.end);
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
    if (!read) {
      return; // Canceled while this was on its way
    }
    const bytes = new Uint8Array(data, HEADER_BYTES);
    const failed = (flags & FLAG_ERROR) !== 0 || read.position + bytes.byteLength > read.requestEnd;
    if (failed) {
      this.reads.delete(id);
      read.controller.error(new Error("The host could not send this part of the film"));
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
