import {
  OPENING_LIMIT,
  PIECE,
  PIECE_LIMIT,
  PIECE_REST,
  PIECES_AHEAD,
  PIECES_AHEAD_FAR,
  PIECES_KEPT,
  PIECES_KEPT_ALONE,
  PIECES_OPEN,
  PIECES_OPEN_GUEST,
  PRINTS_BATCH,
} from "../../shared/constants";
import { sha256, toBase64Url, type Bytes } from "../../shared/bytes";
import type { Film } from "../../shared/control";
import { collect, FilmReader, type Servable } from "./film";
import { HostFilm } from "./lanes";

/** Another guest who can pass on the film. */
export interface Source {
  id: string;
  channel: RTCDataChannel;
}

export interface PiecesOptions {
  filmId: string;
  size: number;
  /** Whom to ask, best first. The host is always the last resort. */
  sources: () => readonly Source[];
  /** Extra open connections to the host. */
  lanes: () => readonly RTCDataChannel[];
  /** Whether the host is so far away that asking for anything takes long. */
  isFar: () => boolean;
  /** Whether extra connections are being set up. */
  areOpening: () => boolean;
  /** Whether others get the film from here, so that it's worth keeping. */
  isHelping: () => boolean;
  /** Asks the host for the fingerprints of a batch of pieces. The answer goes to `addPrints`. */
  askPrints: (batch: number) => void;
  /** This guest sent something that isn't the film. */
  onBad: (id: string) => void;
  now: () => number;
}

interface Loading {
  piece: Promise<Bytes>;
  abort: AbortController;
  wantedBy: Set<AbortSignal>;
}

/** What's known about getting the film from one other guest. */
interface Record {
  reader: FilmReader;
  channel: RTCDataChannel;
  open: number;
  restsUntil: number;
  /** How often in a row it has had to rest. */
  failures: number;
  /** How long a piece usually takes, in milliseconds. */
  pace: number | null;
}

export const printOf = async (piece: Bytes): Promise<string> => toBase64Url(await sha256(piece));

/** Every this many pieces, one comes from a backup, to know how fast they are. */
const TRY_BACKUP = 16;

/**
 * The film as a guest gets it: from the host, or in pieces from other guests, checked against the host's fingerprints.
 * Pieces that others ask for are fetched if they aren't here yet, so a guest can help without having the film first.
 */
export class FilmPieces implements Servable {
  readonly size: number;
  private readonly host: HostFilm;
  private readonly fromHost = { open: 0 };
  private readonly kept = new Map<number, Bytes>();
  private readonly pending = new Map<number, Loading>();
  private readonly records = new Map<string, Record>();
  private readonly unanswered = new Set<number>();
  private readonly prints = new Map<number, PromiseWithResolvers<readonly string[]>>();
  private readonly streams = new Map<ReadableStreamDefaultController<Uint8Array>, AbortController>();
  private readonly waiting: (() => void)[] = [];
  private count = 0;
  /** What `prepare` has asked for. */
  private opening: { start: number; end: number; bytes: Promise<Bytes> }[] = [];
  /** From whom the last piece came, or null for the host. */
  lastFrom: string | null = null;

  constructor(private readonly options: PiecesOptions) {
    this.size = options.size;
    this.host = new HostFilm(options);
  }

  /** Film bytes that have arrived so far. */
  get received(): number {
    const readers = [this.host, ...[...this.records.values()].map(({ reader }) => reader)];
    return readers.reduce((sum, { received }) => sum + received, 0);
  }

  /** Whether some of the film has been asked for and isn't here yet. */
  get isWaiting(): boolean {
    return this.pending.size > 0;
  }

  /** How long a piece takes from each guest that has sent some, in milliseconds. */
  get paces(): { id: string; pace: number }[] {
    return this.options.sources().flatMap(({ id }) => {
      const pace = this.records.get(id)?.pace;
      return pace == null ? [] : [{ id, pace }];
    });
  }

  /** Uses this open channel to the host from now on. */
  attach(channel: RTCDataChannel): void {
    this.host.attach(channel);
    for (const batch of this.unanswered) {
      this.options.askPrints(batch); // An answer may have been lost
    }
  }

  /** Call when `lanes` has changed. */
  lanesChanged(): void {
    this.host.changed();
  }

  /**
   * Gets what's needed for opening the film all at once, because far from the host each question takes long. Also the
   * first pieces, if it's going to be played from the start.
   */
  prepare(opening: Film["opening"], isFromStart: boolean, signal: AbortSignal): void {
    const total = opening?.reduce((sum, [start, end]) => sum + end - start, 0) ?? 0;
    if (opening && total <= OPENING_LIMIT && opening.every(([, end]) => end <= this.size)) {
      this.opening = opening.map(([start, end]) => ({ start, end, bytes: this.host.fetch(start, end, signal) }));
      this.opening.forEach(({ bytes }) => bytes.catch(() => undefined)); // Then it's read as usual
    }
    const ahead = this.options.isFar() ? PIECES_AHEAD_FAR : PIECES_AHEAD;
    for (let i = 0; isFromStart && i < ahead && i * PIECE < this.size; i++) {
      this.get(i, signal).catch(() => undefined);
    }
  }

  addPrints(batch: number, prints: readonly string[]): void {
    this.unanswered.delete(batch);
    this.prints.get(batch)?.resolve(prints);
  }

  read(start: number, end: number): ReadableStream<Uint8Array> {
    let position = start;
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const abort = new AbortController();
    return new ReadableStream<Uint8Array>({
      start: (own) => {
        controller = own;
        this.streams.set(own, abort);
      },
      pull: async () => {
        const prepared = this.opening.find((range) => range.start <= start && end <= range.end);
        const bytes = await prepared?.bytes.catch(() => undefined);
        if (abort.signal.aborted) {
          return;
        }
        if (prepared && bytes) {
          this.streams.delete(controller);
          controller.enqueue(bytes.slice(start - prepared.start, end - prepared.start));
          return controller.close();
        }
        const index = Math.floor(position / PIECE);
        const needed = this.get(index, abort.signal); // Asked for first
        // Reading ahead is for playing. A look at the film's index or its first bytes shouldn't have to wait for more.
        const isGoingOn = end - start > PIECE || this.kept.has(index - 1) || this.pending.has(index - 1);
        const ahead = this.options.isFar() ? PIECES_AHEAD_FAR : PIECES_AHEAD;
        const limit = isGoingOn ? this.size : Math.min(end, this.size);
        for (let i = 1; i < ahead && (index + i) * PIECE < limit; i++) {
          this.get(index + i, abort.signal).catch(() => undefined); // Reported when it's needed
        }
        const piece = await needed.catch((error: unknown) => {
          if (!abort.signal.aborted) {
            throw error;
          }
        });
        if (piece && !abort.signal.aborted) {
          const from = position - index * PIECE;
          const data = piece.slice(from, Math.min(piece.byteLength, from + end - position));
          position += data.byteLength;
          controller.enqueue(data);
          if (position >= end) {
            this.streams.delete(controller);
            controller.close();
          }
        }
      },
      cancel: () => {
        this.streams.delete(controller);
        abort.abort();
      },
    });
  }

  /** Drops every open read, because a seek made them useless. */
  cancelAll(): void {
    for (const [controller, abort] of [...this.streams]) {
      this.streams.delete(controller);
      abort.abort();
      controller.error(new DOMException("Read canceled", "AbortError"));
    }
  }

  async bytes(start: number, end: number, signal: AbortSignal): Promise<Bytes> {
    const result = new Uint8Array(end - start);
    const first = Math.floor(start / PIECE);
    const count = Math.ceil(end / PIECE) - first;
    const pieces = await Promise.all(Array.from({ length: count }, (_, i) => this.get(first + i, signal)));
    for (const [i, piece] of pieces.entries()) {
      const at = (first + i) * PIECE;
      const from = Math.max(start, at);
      result.set(piece.subarray(from - at, Math.min(end, at + piece.byteLength) - at), from - start);
    }
    return result;
  }

  /** A piece stops loading once everyone who asked for it has given up on it. */
  private get(index: number, signal: AbortSignal): Promise<Bytes> {
    const kept = this.kept.get(index);
    if (kept) {
      this.kept.delete(index); // Goes to the end of the line
      this.kept.set(index, kept);
      return Promise.resolve(kept);
    }
    const loading = this.pending.get(index) ?? this.start(index);
    loading.wantedBy.add(signal);
    return new Promise((resolve, reject) => {
      const giveUp = () => {
        loading.wantedBy.delete(signal);
        if (loading.wantedBy.size === 0) {
          this.forget(index, loading);
          loading.abort.abort();
        }
        reject(new DOMException("Not needed any more", "AbortError"));
      };
      if (signal.aborted) {
        return giveUp();
      }
      signal.addEventListener("abort", giveUp, { once: true });
      loading.piece.then(resolve, reject).finally(() => signal.removeEventListener("abort", giveUp));
    });
  }

  private start(index: number): Loading {
    const abort = new AbortController();
    const piece = this.load(index, abort.signal).then((piece) => {
      this.keep(index, piece);
      return piece;
    });
    const loading = { piece, abort, wantedBy: new Set<AbortSignal>() };
    this.pending.set(index, loading);
    piece.catch(() => undefined).finally(() => this.forget(index, loading));
    return loading;
  }

  private forget(index: number, loading: Loading): void {
    if (this.pending.get(index) === loading) {
      this.pending.delete(index);
    }
  }

  private keep(index: number, piece: Bytes): void {
    this.kept.set(index, piece);
    const limit = this.options.isHelping() ? PIECES_KEPT : PIECES_KEPT_ALONE;
    for (const old of this.kept.keys()) {
      if (this.kept.size * PIECE <= limit) {
        break;
      }
      this.kept.delete(old);
    }
  }

  private async load(index: number, signal: AbortSignal): Promise<Bytes> {
    const start = index * PIECE;
    const end = Math.min(start + PIECE, this.size);
    const { now, onBad } = this.options;
    for (const { id, channel } of this.inOrder()) {
      const record = this.recordOf(id, channel);
      if (channel.readyState !== "open" || record.restsUntil > now()) {
        continue;
      }
      const print = await withLimit(this.printFor(index), PIECE_LIMIT);
      if (!print) {
        break; // Without it a piece can't be checked, and the host is the one to ask for both
      }
      await this.turn(record, PIECES_OPEN_GUEST, signal);
      const askedAt = now();
      // Others may be in line before this piece, so what counts is whether anything comes at all. For those far from the
      // host that's not enough: over a single connection it can keep coming and still be too slow to watch.
      const silent = new AbortController();
      const timer = setInterval(() => {
        if (now() - (this.options.isFar() ? askedAt : Math.max(askedAt, record.reader.heardAt)) > PIECE_LIMIT) {
          silent.abort();
        }
      }, PIECE_LIMIT / 6);
      const reading = record.reader.read(start, end);
      const piece = await collect(reading, end - start, AbortSignal.any([signal, silent.signal])).catch(() => null);
      clearInterval(timer);
      this.nextTurn(record);
      signal.throwIfAborted();
      if (!piece) {
        if (record.restsUntil <= now()) {
          record.restsUntil = now() + PIECE_REST * 2 ** record.failures++; // Trying again costs time too
        }
      } else if ((await printOf(piece)) !== print) {
        record.restsUntil = Infinity;
        onBad(id);
      } else {
        const took = now() - askedAt;
        record.failures = 0;
        record.pace = record.pace === null ? took : record.pace * 0.8 + took * 0.2;
        this.lastFrom = id;
        return piece;
      }
    }
    await this.turn(this.fromHost, this.options.isFar() ? PIECES_AHEAD_FAR : PIECES_OPEN, signal);
    try {
      const piece = await this.host.fetch(start, end, signal);
      this.lastFrom = null;
      return piece;
    } finally {
      this.nextTurn(this.fromHost);
    }
  }

  private inOrder(): readonly Source[] {
    const sources = this.options.sources();
    const backup = ++this.count % TRY_BACKUP === 0 ? 1 + ((this.count / TRY_BACKUP) % (sources.length - 1 || 1)) : 0;
    const tried = sources[backup];
    return backup > 0 && tried ? [tried, ...sources.filter((source) => source !== tried)] : sources;
  }

  private recordOf(id: string, channel: RTCDataChannel): Record {
    let record = this.records.get(id);
    if (record?.channel !== channel) {
      const reader = record?.reader ?? new FilmReader(this.options.filmId, this.size);
      reader.attach(channel);
      record = { reader, channel, open: 0, restsUntil: 0, failures: 0, pace: null };
      this.records.set(id, record);
    }
    return record;
  }

  private async printFor(index: number): Promise<string | undefined> {
    const batch = Math.floor(index / PRINTS_BATCH);
    let prints = this.prints.get(batch);
    if (!prints) {
      prints = Promise.withResolvers();
      this.prints.set(batch, prints);
      this.unanswered.add(batch);
      this.options.askPrints(batch);
    }
    return (await prints.promise)[index % PRINTS_BATCH];
  }

  private async turn(from: { open: number }, limit: number, signal: AbortSignal): Promise<void> {
    while (from.open >= limit) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
      signal.throwIfAborted();
    }
    from.open++;
  }

  /** Everyone waiting looks again whether it's their turn. */
  private nextTurn(from: { open: number }): void {
    from.open--;
    this.waiting.splice(0).forEach((go) => go());
  }
}

function withLimit<T>(promise: Promise<T>, limit: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), limit);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
