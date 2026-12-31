import { beforeEach, describe, expect, it } from "vitest";
import { HELP_GROW, LANE_OPEN, PIECE, PRINTS_BATCH } from "../../shared/constants";
import { type Servable, servableFile, serveFilm } from "../../src/net/film";
import { HostFilm } from "../../src/net/lanes";
import { FilmPieces, printOf, type Source } from "../../src/net/pieces";
import { Sharing } from "../../src/room/sharing";

let now = 0;
let sharing: Sharing;
const NINE = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
const joinAll = (ids: string[]) => ids.forEach((id) => sharing.join(id, true, false));
const fromHost = () => [...sharing.plan].filter(([, sources]) => sources.length === 0).map(([id]) => id);
const everyone = (ahead: number, except: Record<string, number> = {}) =>
  [...sharing.plan.keys()].forEach((id) => sharing.report(id, except[id] ?? ahead, []));
const stepsOf = (id: string): number => {
  const main = sharing.plan.get(id)![0];
  return main === undefined ? 1 : stepsOf(main) + 1;
};

beforeEach(() => {
  now = 1000;
  sharing = new Sharing(() => now);
});

describe("who gets the film from whom", () => {
  it("leaves small rooms alone, and has the host send three copies to nine", () => {
    joinAll(["a", "b"]);
    expect(fromHost()).toEqual(["a", "b"]);
    joinAll(NINE);
    expect(fromHost()).toHaveLength(3);
  });

  it("gives everyone two backups when there are enough people, and never goes in circles", () => {
    joinAll(NINE);
    const seen: string[] = [];
    for (const [id, sources] of sharing.plan) {
      expect(sources.every((source) => seen.includes(source))).toBe(true); // Only people placed before them
      expect(new Set(sources).size).toBe(sources.length);
      seen.push(id);
    }
    expect([...sharing.plan.values()].filter((sources) => sources.length === 3).length).toBeGreaterThanOrEqual(6);
  });

  it("takes two steps for nine once helpers have shown they can do more", () => {
    joinAll(NINE);
    for (let i = 0; i < 6; i++) {
      now += HELP_GROW;
      everyone(30);
    }
    expect(fromHost()).toHaveLength(3);
    expect(Math.max(...NINE.map(stepsOf))).toBe(2);
    expect(Math.max(...NINE.map((id) => sharing.helpedBy(id).length))).toBe(2);
  });

  it("asks less of a helper who can't keep up, but doesn't blame one who has too little too", () => {
    joinAll(NINE);
    const [child, [helper]] = [...sharing.plan].find(([, sources]) => sources.length > 0) as [string, string[]];
    everyone(30);
    for (let i = 0; i < 6; i++) {
      now += 2000;
      everyone(2);
    }
    everyone(30);
    expect(sharing.plan.get(child)![0]).toBe(helper);
    for (let i = 0; i < 6; i++) {
      now += 2000;
      everyone(30, { [child]: 2 });
    }
    expect(sharing.plan.get(child)![0]).not.toBe(helper);
    expect(sharing.helpedBy(helper!)).toEqual([]);
  });

  it("blames nobody for having to load again after a skip", () => {
    joinAll(NINE);
    const [child, [helper]] = [...sharing.plan].find(([, sources]) => sources.length > 0) as [string, string[]];
    everyone(30);
    sharing.startOver();
    for (let i = 0; i < 9; i++) {
      now += 2000;
      everyone(12, { [child]: 5 });
    }
    expect(sharing.plan.get(child)![0]).toBe(helper);
  });

  it("respects phones, those who want the host, pairs that can't connect, and those who sent rubbish", () => {
    NINE.forEach((id) => sharing.join(id, id !== "a", id === "b"));
    expect(sharing.plan.get("b")).toEqual([]);
    expect(sharing.helpedBy("a")).toEqual([]);
    const [child, [helper]] = [...sharing.plan].find(([, sources]) => sources.length > 0) as [string, string[]];
    sharing.keepApart(child, helper!);
    expect(sharing.plan.get(child)).not.toContain(helper);
    sharing.distrust("c");
    expect([...sharing.plan.values()].flat()).not.toContain("c");
  });

  it("falls back on the host when nobody can help, and changes little when someone leaves", () => {
    NINE.forEach((id) => sharing.join(id, false, false));
    expect(fromHost()).toHaveLength(9);
    joinAll(NINE);
    const before = new Map(sharing.plan);
    const last = [...before.keys()].at(-1)!;
    sharing.leave(last);
    expect([...sharing.plan].filter(([id, [main]]) => before.get(id)![0] !== main)).toEqual([]);
  });

  it("prefers whoever sends pieces faster", () => {
    joinAll(NINE);
    const [child, sources] = [...sharing.plan].findLast(([, sources]) => sources.length === 3) as [string, string[]];
    const steps = new Set(sources.map(stepsOf));
    expect(steps.size).toBeGreaterThan(0);
    sharing.report(
      child,
      30,
      sources.map((id, i) => ({ id, pace: i === 0 ? 3000 : 20 })),
    );
    sharing.join("j", true, false);
    expect(sharing.plan.get(child)![0]).not.toBe(sources[0]);
  });
});

class FakeChannel extends EventTarget {
  other?: FakeChannel;
  binaryType = "";
  readyState = "open";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  change = (data: unknown) => data;
  send(data: unknown) {
    const sent = this.change(data);
    if (sent !== null) {
      this.pass(sent);
    }
  }
  pass(sent: unknown) {
    const received = sent instanceof Uint8Array ? sent.slice().buffer : sent;
    setTimeout(() => this.other?.dispatchEvent(Object.assign(new Event("message"), { data: received })));
  }
}
function pairOfChannels() {
  const [here, there] = [new FakeChannel(), new FakeChannel()];
  here.other = there;
  there.other = here;
  return { here, there, channel: here as unknown as RTCDataChannel, far: there as unknown as RTCDataChannel };
}

describe("the film in pieces", () => {
  const bytes = crypto.getRandomValues(new Uint8Array(65536));
  const film = new Uint8Array(PIECE * 5 + 1234).map((_, i) => bytes[i % 65521]! ^ (i >> 16));
  const file = new Blob([film]);

  function guest(sources: Source[] = [], isHelping = false) {
    const host = pairOfChannels();
    const bad: string[] = [];
    let sent = 0;
    serveFilm(
      host.far,
      () => ({ film: { filmId: "film" }, source: servableFile(file) }),
      (bytes) => (sent += bytes),
    );
    const pieces: FilmPieces = new FilmPieces({
      filmId: "film",
      size: film.byteLength,
      sources: () => sources,
      lanes: () => [],
      isFar: () => false,
      areOpening: () => false,
      isHelping: () => isHelping,
      askPrints: async (batch) => {
        const prints: string[] = [];
        for (let i = batch * PRINTS_BATCH * PIECE; i < film.byteLength; i += PIECE) {
          prints.push(await printOf(film.slice(i, i + PIECE)));
        }
        pieces.addPrints(batch, prints);
      },
      onBad: (id) => bad.push(id),
      now: () => performance.now(),
    });
    pieces.attach(host.channel);
    return { pieces, bad, fromHost: () => sent };
  }
  /** Lets `helper` pass the film on. */
  function link(helper: Servable, id: string) {
    const channels = pairOfChannels();
    serveFilm(channels.far, () => ({ film: { filmId: "film" }, source: helper }));
    return { source: { id, channel: channels.channel }, far: channels.there };
  }
  const readAll = async (pieces: FilmPieces, start = 0, end = film.byteLength) =>
    new Uint8Array(
      await new Response(pieces.read(start, end) as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer(),
    );

  it("comes through two other guests unchanged, and leaves the host once", async () => {
    const first = guest([], true);
    const second = guest([link(first.pieces, "first").source], true);
    const third = guest([link(second.pieces, "second").source]);
    const all = await Promise.all([first, second, third].map(({ pieces }) => readAll(pieces)));
    all.forEach((copy) => expect(Buffer.compare(copy, film)).toBe(0));
    expect(first.fromHost()).toBe(film.byteLength);
    expect(second.fromHost() + third.fromHost()).toBe(0);
    expect(
      Buffer.compare(await readAll(third.pieces, PIECE - 5, PIECE * 3 + 7), film.slice(PIECE - 5, PIECE * 3 + 7)),
    ).toBe(0);
  });

  it("doesn't accept changed film, says who sent it, and goes on without them", async () => {
    const liar = link(guest([], true).pieces, "liar");
    liar.far.change = (data) => {
      if (data instanceof Uint8Array && data.byteLength > 100) {
        data[50]! ^= 1;
      }
      return data;
    };
    const honest = guest([], true);
    const own = guest([liar.source, link(honest.pieces, "honest").source]);
    expect(Buffer.compare(await readAll(own.pieces), film)).toBe(0);
    expect(new Set(own.bad)).toEqual(new Set(["liar"]));
    expect(own.fromHost()).toBe(0);
  });

  it("goes to the host when a guest goes silent", async () => {
    const silent = link(guest([], true).pieces, "silent");
    silent.far.change = () => null;
    const own = guest([silent.source]);
    const startedAt = performance.now();
    expect(Buffer.compare(await readAll(own.pieces), film)).toBe(0);
    expect(performance.now() - startedAt).toBeLessThan(4500); // One wait, not one per piece
    expect(own.fromHost()).toBe(film.byteLength);
  });

  it("waits for a guest who still has to fetch a piece", async () => {
    const helper = guest([], true).pieces;
    const slow = { size: helper.size, bytes: helper.bytes.bind(helper) };
    slow.bytes = async (...range) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      return helper.bytes(...range);
    };
    const own = guest([link(slow, "slow").source]);
    expect(Buffer.compare(await readAll(own.pieces, 0, PIECE), film.slice(0, PIECE))).toBe(0);
    expect(own.fromHost()).toBe(0);
  });

  it("keeps pieces coming for others when a seek cancels its own reads", async () => {
    const helper = guest([], true);
    const child = guest([link(helper.pieces, "helper").source]);
    const own = readAll(helper.pieces);
    const theirs = readAll(child.pieces);
    helper.pieces.cancelAll();
    await expect(own).rejects.toThrow();
    expect(Buffer.compare(await theirs, film)).toBe(0);
  });

  describe("over several connections", () => {
    /** Extra connections to a host. `far.change` decides what gets through. */
    function lanes(count: number) {
      const all = Array.from({ length: count }, pairOfChannels);
      const open = new Set(all);
      let isFar = true;
      const asked = all.map(() => 0);
      all.forEach(({ far, there }, i) => {
        serveFilm(far, () => ({ film: { filmId: "film" }, source: servableFile(file) }));
        there.addEventListener("message", ({ data }: any) => (asked[i]! += "r" in JSON.parse(data) ? 1 : 0));
      });
      const host = new HostFilm({
        filmId: "film",
        size: film.byteLength,
        lanes: () => [...open].map(({ channel }) => channel),
        isFar: () => isFar,
        areOpening: () => false,
      });
      host.changed();
      const close = (i: number) => {
        open.delete(all[i]!);
        host.changed();
      };
      const fetch = async (end: number) =>
        expect(Buffer.compare(await host.fetch(0, end, new AbortController().signal), film.slice(0, end))).toBe(0);
      return { all, asked, host, close, fetch, near: () => (isFar = false) };
    }

    it("spreads a piece over all of them", async () => {
      const { asked, fetch } = lanes(4);
      await fetch(PIECE);
      expect(Math.max(...asked)).toBeLessThanOrEqual(LANE_OPEN + 1);
      expect(Math.min(...asked)).toBeGreaterThan(1);
    });

    it("asks another when one goes silent, closes or turns it down", async () => {
      const { all, asked, close, fetch } = lanes(4);
      all[0]!.there.change = () => null;
      all[1]!.there.change = () => null;
      setTimeout(() => close(1), 50);
      const refusal = new Uint8Array(8);
      all[2]!.there.change = (data) => {
        refusal.set((data as Uint8Array).subarray(0, 4));
        refusal[7] = 2;
        return asked[2]! < 4 ? refusal : data;
      };
      await fetch(PIECE);
    });

    it("puts nothing in the wrong place when messages overtake each other", async () => {
      const { all, fetch, near } = lanes(3);
      all.forEach(({ channel, there }) => {
        Object.assign(channel, { ordered: false });
        const held: Uint8Array[] = [];
        there.change = (data) => {
          held.push((data as Uint8Array).slice());
          setTimeout(() => held.length > 0 && there.pass(held.pop()!), held.length * 5); // Last one first
          return null;
        };
      });
      near(); // Asks for whole pieces, as before it's known how far away the host is
      await fetch(PIECE);
    });

    it("waits for a connection when there are none, unless it isn't needed any more", async () => {
      const { all, host, close, fetch } = lanes(1);
      close(0);
      const stop = new AbortController();
      const canceled = host.fetch(0, PIECE, stop.signal);
      const waiting = fetch(PIECE);
      stop.abort();
      host.attach(all[0]!.channel);
      await expect(canceled).rejects.toThrow();
      await waiting;
    });
  });
});
