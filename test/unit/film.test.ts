import { describe, expect, it } from "vitest";
import { FILM_HIGH_WATER, FILM_MAX_REQUEST } from "../../shared/constants";
import { FilmReader, parseFilmRequest, serveFilm } from "../../src/net/film";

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
  serveFilm(host as unknown as RTCDataChannel, "film", file);
  const reader = new FilmReader(guest as unknown as RTCDataChannel, "film", file.size);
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
    const [long, short] = await Promise.all([
      bytesOf(reader.read(1000, content.length)),
      bytesOf(reader.read(5, 6)),
    ]);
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
    await expect.poll(() => host.sent.map(flagsOf)).toEqual([2, 2]);

    host.sent = [];
    host.bufferedAmount = FILM_HIGH_WATER + 1; // Keeps the first eight open
    for (let r = 10; r < 19; r++) {
      ask({ r, film: "film", start: 0, end: 1 });
    }
    await expect.poll(() => host.sent.map(flagsOf)).toEqual([2]);
  });

  it("fails open reads when the connection closes", async () => {
    const { guest, reader } = connect(new Blob([content]));
    const read = bytesOf(reader.read(0, content.length));
    guest.close();
    await expect(read).rejects.toThrow("closed");
  });
});

describe("parseFilmRequest", () => {
  it.each(["", "null", "[]", "5", '{"r":1}', '{"r":-1,"film":"f","start":0,"end":1}', '{"r":1,"film":"f","start":2,"end":1}', '{"r":1,"film":"f","start":0.5,"end":1}', '{"cancel":"1"}'])(
    "rejects %s",
    (text) => expect(parseFilmRequest(text)).toBeNull(),
  );
});
