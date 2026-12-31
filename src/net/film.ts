/*
 * Adapted from howardchung/watchparty, src/utils/p2pRangeShare.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 *
 * Changed: streaming reads, cancellation, request limits and binary error replies.
 */
import {
  FILM_CHUNK,
  FILM_HIGH_WATER,
  FILM_LOW_WATER,
  FILM_MAX_OPEN,
  FILM_MAX_REQUEST,
} from "../../shared/constants";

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

export function parseFilmRequest(data: unknown): FilmRequest | null {
  let value: Partial<Record<"r" | "film" | "start" | "end" | "cancel", unknown>> | null;
  try {
    value = JSON.parse(String(data)) as typeof value;
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { r, film, start, end, cancel } = value;
  if (isId(cancel)) {
    return { cancel };
  }
  const valid =
    isId(r) &&
    typeof film === "string" &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    (start as number) >= 0 &&
    (end as number) > (start as number);
  return valid ? { r, film, start: start as number, end: end as number } : null;
}

const isId = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffffffff;

/** Answers one guest's film requests from the host's file, in the order they arrive. */
export function serveFilm(channel: RTCDataChannel, filmId: string, file: Blob): void {
  const open = new Set<number>();
  let queue = Promise.resolve();
  channel.bufferedAmountLowThreshold = FILM_LOW_WATER;

  const reply = async ({ r, start, end }: { r: number; start: number; end: number }) => {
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
    const end = Math.min(request.end, start + FILM_MAX_REQUEST, file.size);
    if (request.film !== filmId || start >= end || open.size >= FILM_MAX_OPEN || open.has(r)) {
      channel.send(frame(r, FLAG_ERROR));
      return;
    }
    open.add(r);
    queue = queue
      .then(() => reply({ r, start, end }))
      .catch((error: unknown) => {
        console.error("[film] could not read the file", error);
        if (channel.readyState === "open") {
          channel.send(frame(r, FLAG_ERROR));
        }
      })
      .finally(() => open.delete(r));
  });
}

function drained(channel: RTCDataChannel): Promise<void> {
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
  controller: ReadableStreamDefaultController<Uint8Array>;
  position: number;
  end: number;
  /** End of the request in flight. A long read is made of several requests. */
  requestEnd: number;
}

/** Reads the host's film over a data channel. */
export class FilmReader {
  private readonly reads = new Map<number, OpenRead>();
  private nextId = 0;

  constructor(
    private readonly channel: RTCDataChannel,
    private readonly filmId: string,
    readonly size: number,
  ) {
    channel.binaryType = "arraybuffer";
    channel.addEventListener("message", this.onMessage);
    channel.addEventListener("close", () => this.failAll(new Error("The connection to the host closed")));
  }

  /** Streams the bytes from `start` up to, but not including, `end`. */
  read(start: number, end: number): ReadableStream<Uint8Array> {
    let id: number;
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        id = this.request({ controller, position: start, end, requestEnd: start });
      },
      cancel: () => this.cancel(id),
    });
  }

  /** Drops every open read, because a seek made them useless. */
  cancelAll(): void {
    for (const id of [...this.reads.keys()]) {
      const { controller } = this.reads.get(id)!;
      this.cancel(id);
      controller.error(new DOMException("Read canceled", "AbortError"));
    }
  }

  private request(read: OpenRead): number {
    const id = this.nextId++;
    if (this.channel.readyState !== "open") {
      read.controller.error(new Error("The connection to the host closed"));
      return id;
    }
    read.requestEnd = Math.min(read.position + FILM_MAX_REQUEST, read.end);
    this.reads.set(id, read);
    this.send({ r: id, film: this.filmId, start: read.position, end: read.requestEnd });
    return id;
  }

  private cancel(id: number): void {
    if (this.reads.delete(id)) {
      this.send({ cancel: id });
    }
  }

  private send(request: FilmRequest): void {
    if (this.channel.readyState === "open") {
      this.channel.send(JSON.stringify(request));
    }
  }

  private readonly onMessage = ({ data }: MessageEvent): void => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < HEADER_BYTES) {
      return;
    }
    const view = new DataView(data);
    const id = view.getUint32(0);
    const flags = view.getUint32(4);
    const read = this.reads.get(id);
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
  };

  private failAll(error: Error): void {
    for (const { controller } of this.reads.values()) {
      controller.error(error);
    }
    this.reads.clear();
  }
}
