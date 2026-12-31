import {
  LANE_OPEN,
  LANE_PART,
  LANE_PATIENCE_MAX,
  LANE_PATIENCE_MIN,
  LANE_PAUSE,
  LANE_REST,
  LANE_SPACING,
  LANE_TRIES,
  LANES_FROM,
  LANES_MAX,
  LANES_SETUP,
  PIECES_OPEN,
} from "../../shared/constants";
import type { Bytes } from "../../shared/bytes";
import type { ToHost } from "../../shared/control";
import type { PeerSignal } from "../../shared/entry";
import { collect, FilmReader } from "./film";
import { Peer } from "./peer";

/**
 * A guest's extra connections to the host. Browsers make a connection slow down for every lost packet, and over a long
 * distance it takes very long to get up to speed again: with a quarter of a second there and back, losing one packet in
 * a hundred leaves half a megabit per second. Several connections don't all slow down at once.
 */
export class Lanes {
  private readonly lanes = new Map<number, { peer: Peer; channel: RTCDataChannel }>();
  /** How many there should be, once it's known how far away the host is. */
  private wanted?: number;
  private next = 0;
  private restsUntil = 0;
  private firstAt?: number;

  constructor(
    private readonly iceServers: RTCIceServer[],
    private readonly send: (message: ToHost) => void,
    /** One has opened or closed, or it has turned out that they are needed. */
    private readonly onChange: () => void,
  ) {}

  get channels(): readonly RTCDataChannel[] {
    return [...this.lanes.values()].map(({ channel }) => channel).filter(({ readyState }) => readyState === "open");
  }

  /** Whether the host is so far away that these are used, or may be. They may not be open yet. */
  get areNeeded(): boolean {
    return this.wanted !== 0;
  }

  /**
   * Whether the usual connection has to be kept free for now, because these are set up through it. Behind film that's
   * already on its way, that took 25 seconds instead of one.
   */
  get areOpening(): boolean {
    const isLate = performance.now() - (this.firstAt ?? Infinity) > LANES_SETUP;
    return this.wanted === undefined || (this.channels.length < this.wanted / 2 && !isLate);
  }

  /** Opens as many as this distance needs, in milliseconds there and back. Nearby, the usual connection is enough. */
  fit(roundTrip: number): void {
    const count = roundTrip < LANES_FROM ? 0 : Math.min(LANES_MAX, Math.ceil(roundTrip / LANE_SPACING));
    if (count > (this.wanted ?? -1)) {
      this.wanted = count;
      this.onChange();
    }
    while (this.lanes.size < (this.wanted ?? 0) && performance.now() >= this.restsUntil) {
      this.open();
    }
  }

  signal(lane: number, signal: PeerSignal): void {
    this.lanes.get(lane)?.peer.handleSignal(signal);
  }

  close(): void {
    this.restsUntil = Infinity;
    this.lanes.forEach(({ peer }) => peer.close());
    this.lanes.clear();
  }

  private open(): void {
    const lane = this.next++;
    this.firstAt ??= performance.now();
    const failed = () => {
      if (this.lanes.delete(lane)) {
        peer.close();
        this.restsUntil = Math.max(this.restsUntil, performance.now() + LANE_REST);
        this.onChange();
      }
    };
    const peer = new Peer(this.iceServers, (signal) => this.send({ t: "lane", lane, signal }), failed);
    const channel = peer.pc.createDataChannel("film", { ordered: false });
    this.lanes.set(lane, { peer, channel });
    channel.onopen = this.onChange;
    channel.onclose = failed;
    peer.offer();
  }
}

interface Lane {
  channel: RTCDataChannel;
  reader: FilmReader;
  open: number;
  /** How long a part usually takes, in milliseconds. */
  pace: number | null;
  gone: AbortController;
}

/** Gets film from the host, in small parts over every connection there is. Waits while there's none. */
export class HostFilm {
  private main?: RTCDataChannel;
  private readonly lanes = new Map<RTCDataChannel, Lane>();
  private readonly waiting: (() => void)[] = [];
  /** What came over connections that are gone. */
  private receivedBefore = 0;

  constructor(
    private readonly options: {
      filmId: string;
      size: number;
      /** Extra open connections to the host. */
      lanes: () => readonly RTCDataChannel[];
      /** Whether they're needed, because asking for anything takes long. */
      isFar: () => boolean;
      /** Whether they're being set up. */
      areOpening: () => boolean;
    },
  ) {}

  /** Film bytes that have arrived so far. */
  get received(): number {
    return [...this.lanes.values()].reduce((sum, { reader }) => sum + reader.received, this.receivedBefore);
  }

  /** Uses this open channel from now on, next to any extra ones. */
  attach(channel: RTCDataChannel): void {
    this.main = channel;
    this.changed();
  }

  /** Call when an extra connection has opened or closed. */
  changed(): void {
    const extra = this.options.lanes();
    // With enough others, the first connection is left to what keeps everyone together
    const channels = extra.length > 1 || !this.main ? extra : [this.main, ...extra];
    for (const channel of channels) {
      if (!this.lanes.has(channel)) {
        const reader = new FilmReader(this.options.filmId, this.options.size);
        reader.attach(channel);
        this.lanes.set(channel, { channel, reader, open: 0, pace: null, gone: new AbortController() });
      }
    }
    for (const [channel, { reader, gone }] of [...this.lanes]) {
      if (channel !== this.main && !extra.includes(channel)) {
        this.receivedBefore += reader.received;
        this.lanes.delete(channel);
        gone.abort();
      }
    }
    this.wake();
  }

  async fetch(start: number, end: number, signal: AbortSignal): Promise<Bytes> {
    const result = new Uint8Array(end - start);
    const failed = new AbortController();
    const needed = AbortSignal.any([signal, failed.signal]);
    // A connection takes a while to get up to speed, so far away each gets a little
    const size = this.options.isFar() ? LANE_PART : end - start;
    const starts = Array.from({ length: Math.ceil((end - start) / size) }, (_, i) => start + i * size);
    try {
      await Promise.all(
        starts.map(async (from) => {
          result.set(await this.part(from, Math.min(from + size, end), needed), from - start);
        }),
      );
      return result;
    } finally {
      failed.abort(); // One part missing makes the others useless
    }
  }

  /** Asks for a part, and again over another connection each time it takes long. Whichever comes first is used. */
  private async part(start: number, end: number, signal: AbortSignal): Promise<Bytes> {
    const done = new AbortController();
    const needed = AbortSignal.any([signal, done.signal]);
    const asked = new Map<Lane, Promise<Bytes | Lane>>();
    let refused = 0;
    const ask = (lane: Lane) => {
      lane.open++; // At once, because others are looking for one too
      const answer = this.ask(lane, start, end, needed).catch((error: unknown) => {
        const isLost = lane.gone.signal.aborted;
        if (signal.aborted || (!isLost && ++refused >= LANE_TRIES)) {
          throw error;
        }
        return lane; // Its connection is gone, or the host has too much to do for it
      });
      answer.catch(() => undefined); // May come after another
      asked.set(lane, answer);
    };
    try {
      for (;;) {
        if (asked.size === 0) {
          await this.turn(needed, ask);
        }
        const result = await Promise.race([...asked.values(), wait(this.patience)]);
        if (result instanceof Uint8Array) {
          return result;
        }
        if (result) {
          asked.delete(result);
          await wait(LANE_PAUSE);
          continue;
        }
        // It's stuck behind something that got lost
        const other = this.free.find((lane) => !asked.has(lane));
        if (other) {
          ask(other);
        }
      }
    } finally {
      done.abort();
    }
  }

  private async ask(lane: Lane, start: number, end: number, signal: AbortSignal): Promise<Bytes> {
    const askedAt = performance.now();
    try {
      const reading = lane.reader.read(start, end);
      const part = await collect(reading, end - start, AbortSignal.any([signal, lane.gone.signal]));
      const took = performance.now() - askedAt;
      lane.pace = lane.pace === null ? took : lane.pace * 0.8 + took * 0.2;
      return part;
    } finally {
      lane.open--;
      this.wake();
    }
  }

  /** How long a part may take before it's asked for again, in milliseconds. */
  private get patience(): number {
    const paces = this.usable.flatMap(({ pace }) => pace ?? []);
    const usual = paces.reduce((sum, pace) => sum + pace, 0) / (paces.length || 1);
    return Math.min(LANE_PATIENCE_MAX, Math.max(LANE_PATIENCE_MIN, usual * 3));
  }

  private get usable(): Lane[] {
    const extra = [...this.lanes.values()].filter(({ channel }) => channel !== this.main);
    return extra.length > 1 ? extra : [...this.lanes.values()].filter(({ channel }) => channel.readyState === "open");
  }

  /** The ones that can be asked for more, best first. */
  private get free(): Lane[] {
    const limit = this.options.areOpening() ? 1 : this.options.isFar() ? LANE_OPEN : PIECES_OPEN;
    return this.usable.filter(({ open }) => open < limit).sort(byWait);
  }

  private async turn(signal: AbortSignal, use: (lane: Lane) => void): Promise<void> {
    for (;;) {
      signal.throwIfAborted();
      const [lane] = this.free;
      if (lane) {
        return use(lane);
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  /** Everyone waiting looks again whether it's their turn. */
  private wake(): void {
    this.waiting.splice(0).forEach((go) => go());
  }
}

const byWait = (a: Lane, b: Lane) => (a.open + 1) * (a.pace ?? 1) - (b.open + 1) * (b.pace ?? 1);

const wait = (duration: number) => new Promise<undefined>((resolve) => setTimeout(resolve, duration));
