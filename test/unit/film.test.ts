import { describe, expect, it } from "vitest";
import { FILM_HIGH_WATER, FILM_MAX_OPEN, FILM_MAX_OPEN_GUEST, FILM_MAX_REQUEST } from "../../shared/constants";
import { FilmReader, parseFilmRequest, servableFile, serveFilm } from "../../src/net/film";

/** One end of an in-memory data channel. Messages arrive in order, and count as waiting to be sent until they do. */
class FakeChannel extends EventTarget {
  other!: FakeChannel;
  readyState = "open";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType = "arraybuffer";
  sent: (string | Uint8Array)[] = [];

  send(data: string | Uint8Array): void {
    this.sent.push(data);
    const copy = typeof data === "string" ? data : data.slice().buffer;
    this.bufferedAmount += data.length;
    setTimeout(() => {
      if (this.readyState === "closed") {
        return; // Lost with the connection
      }
      this.other.dispatchEvent(new MessageEvent("message", { data: copy }));
      const before = this.bufferedAmount;
      this.bufferedAmount -= data.length;
      if (before > this.bufferedAmountLowThreshold && this.bufferedAmount <= this.bufferedAmountLowThreshold) {
        this.dispatchEvent(new Event("bufferedamountlow"));
      }
    });
  }

  close(): void {
    this.readyState = "closed";
    this.dispatchEvent(new Event("close"));
  }
}

function connect(file: Blob) {
  const host = new FakeChannel();
  const guest = new FakeChannel();
  host.other = guest;
  guest.other = host;
  serveFilm(host as unknown as RTCDataChannel, () => ({ film: { filmId: "film" }, source: servableFile(file) }));
  const reader = new FilmReader("film", file.size);
  reader.attach(guest as unknown as RTCDataChannel);
  return { host, guest, reader };
}

const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer());

const content = Uint8Array.from({ length: FILM_MAX_REQUEST + 3_000_000 }, (_, i) => (i * 7 + (i >> 8)) & 255);
const flagsOf = (message: string | Uint8Array | undefined) =>
  message instanceof Uint8Array ? new DataView(message.buffer).getUint32(4) : null;

describe("film channel", () => {
  it("returns exactly the bytes asked for, across several requests", async () => {
    const { guest, reader } = connect(new Blob([content]));
    const [long, short] = await Promise.all([bytesOf(reader.read(1000, content.length)), bytesOf(reader.read(5, 6))]);
    expect(Buffer.compare(long, content.subarray(1000))).toBe(0);
    expect([...short]).toEqual([content[5]]);
    expect(guest.sent.length).toBe(3); // The long read needs two requests
  });

  it("stops sending when a read is canceled", async () => {
    const { host, reader } = connect(new Blob([content]));
    const stream = reader.read(0, content.length).getReader();
    await stream.read();
    await stream.cancel();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host.sent.length).toBeLessThan(40); // One request alone would be 140 messages
  });

  it("lets go of a canceled request, also when its number is used again", async () => {
    const { host, guest } = connect(new Blob([content]));
    const ask = (message: object) => guest.send(JSON.stringify(message));
    ask({ r: 1, film: "film", start: 0, end: 5_000_000 });
    ask({ r: 2, film: "film", start: 0, end: 5_000_000 });
    ask({ cancel: 2 });
    ask({ r: 2, film: "film", start: 7, end: 9 });
    ask({ cancel: 1 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = host.sent.filter((data) => new DataView((data as Uint8Array).buffer).getUint32(0) === 2);
    expect(second.map((data) => [...(data as Uint8Array).slice(8)])).toEqual([[...content.subarray(7, 9)]]);
  });

  it("drops every open read on cancelAll and can still read afterwards", async () => {
    const { reader } = connect(new Blob([content]));
    const useless = bytesOf(reader.read(0, content.length));
    reader.cancelAll();
    await expect(useless).rejects.toThrow("Read canceled");
    expect(await bytesOf(reader.read(0, 100_000))).toEqual(content.subarray(0, 100_000));
  });

  it("pauses while too much is waiting to be sent", async () => {
    const { host, reader } = connect(new Blob([content]));
    host.bufferedAmount = FILM_HIGH_WATER + 1;
    const read = bytesOf(reader.read(0, 1000));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.sent).toEqual([]);
    host.bufferedAmount = 0;
    host.dispatchEvent(new Event("bufferedamountlow"));
    expect((await read).length).toBe(1000);
  });

  it("refuses ranges outside the file, other films and too many requests", async () => {
    const { host, guest } = connect(new Blob([content]));
    const ask = (request: object) => guest.send(JSON.stringify(request));
    ask({ r: 1, film: "film", start: content.length, end: content.length + 1 });
    ask({ r: 2, film: "other", start: 0, end: 1 });
    ask({ r: 3, film: "film", start: 2, end: 1 });
    await expect.poll(() => host.sent.map(flagsOf)).toEqual([2, 2, 2]);

    host.sent = [];
    host.bufferedAmount = FILM_HIGH_WATER + 1; // Keeps the first ones open
    for (let r = 10; r <= 10 + FILM_MAX_OPEN; r++) {
      ask({ r, film: "film", start: 0, end: 1 });
    }
    await expect.poll(() => host.sent.map(flagsOf)).toEqual([2]);
  });

  it("limits what one guest has open over all their connections, and forgets what they cancel", async () => {
    const all = { open: 0 };
    const channels = Array.from({ length: 10 }, () => {
      const host = new FakeChannel();
      host.other = new FakeChannel();
      serveFilm(
        host as unknown as RTCDataChannel,
        () => ({ film: { filmId: "film" }, source: { size: 1e9, bytes: () => new Promise(() => undefined) } }),
        undefined,
        { all },
      );
      return host;
    });
    const say = (host: FakeChannel, message: object) =>
      host.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    channels.forEach((host) => {
      for (let r = 0; r < FILM_MAX_OPEN; r++) {
        say(host, { r, film: "film", start: 0, end: 10 });
      }
    });
    expect(all.open).toBe(FILM_MAX_OPEN_GUEST);
    expect(flagsOf(channels.at(-1)!.sent[0])).toBe(2);
  });

  it("makes room again once a canceled part has been read", async () => {
    const all = { open: 0 };
    const host = new FakeChannel();
    host.other = new FakeChannel();
    serveFilm(
      host as unknown as RTCDataChannel,
      () => ({ film: { filmId: "film" }, source: servableFile(new Blob([content])) }),
      undefined,
      { all },
    );
    for (const message of [{ r: 1, film: "film", start: 0, end: 1e6 }, { cancel: 1 }]) {
      host.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
    expect(all.open).toBe(1);
    await expect.poll(() => all.open).toBe(0);
  });

  it("finishes a read over the next connection when one is lost", async () => {
    const { host, guest, reader } = connect(new Blob([content]));
    const read = bytesOf(reader.read(0, content.length));
    while (host.sent.length <= 20) {
      await new Promise((resolve) => setTimeout(resolve)); // expect.poll is too slow: the read would be over
    }
    host.close();
    guest.close();

    const next = connect(new Blob([content]));
    reader.attach(next.guest as unknown as RTCDataChannel);
    expect(Buffer.compare(await read, content)).toBe(0);
    const [first] = next.guest.sent;
    expect(JSON.parse(first as string).start).toBeGreaterThan(0); // Only what was missing
  });
});

describe("parseFilmRequest", () => {
  it.each([
    "",
    "null",
    "[]",
    "5",
    '{"r":1}',
    '{"r":-1,"film":"f","start":0,"end":1}',
    '{"r":1,"film":"f","start":0.5,"end":1}',
    '{"cancel":"1"}',
  ])("rejects %s", (text) => expect(parseFilmRequest(text)).toBeNull());
});
