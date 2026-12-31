import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { askToJoin, expectInRoom, expectPlaying, letIn, openFilm, openPage } from "./room";
import { hashToken, randomId } from "../../shared/bytes";
import {
  HELLO_LIMIT,
  SERVER_MAX_SOCKETS,
  SERVER_SPARE_SOCKETS,
  SILENT_AFTER,
  TAKEOVER_AFTER,
} from "../../shared/constants";
import { ALIVE, ALIVE_ANSWER, type FromServer, type Sealed, type ToServer } from "../../shared/signaling";

const FORGETFUL = "http://localhost:8798";

test("the server sees and stores nothing private", async ({ browser, baseURL }) => {
  const seen: string[] = [];
  const watch = async (page: Page) => {
    page.on("request", (request) => {
      seen.push(request.url(), JSON.stringify(request.headers()), request.postData() ?? "");
    });
    page.on("websocket", (socket) => {
      seen.push(socket.url());
      socket.on("framesent", ({ payload }) => seen.push(payload.toString()));
      socket.on("framereceived", ({ payload }) => seen.push(payload.toString()));
    });
    await page.addInitScript(() => {
      const store = window as unknown as { connections: RTCPeerConnection[] };
      store.connections = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          store.connections.push(this);
        }
      };
    });
  };
  const name = "Zanzibar Quill";
  const host = await openPage(browser, "host", watch);
  const guest = await openPage(browser, "guest", watch);
  const link = await openFilm(host, "h264-aac.mkv", "Wilhelmina Oak");
  await askToJoin(guest, link, name);
  await letIn(host, name);
  await expectInRoom(guest);
  await guest.getByRole("button", { name: "Play" }).click();
  await expectPlaying(guest);
  await host.getByRole("button", { name: `Make ${name} the host` }).click();
  await host.getByRole("button", { name: "Make host", exact: true }).click();
  await expect(guest.locator(".your-role")).toContainText("Host");
  await expect(host.getByRole("status")).toHaveText(`${name} is the host now.`);

  const describe = (page: Page) =>
    page.evaluate(
      () => (window as unknown as { connections: RTCPeerConnection[] }).connections[0]!.localDescription!.sdp,
    );
  const used = (await Promise.all([describe(host), describe(guest)])).flatMap((sdp) => [
    /a=ice-ufrag:(.+)/.exec(sdp)![1]!.trim(),
    /a=ice-pwd:(.+)/.exec(sdp)![1]!.trim(),
    /a=fingerprint:sha-256 (.+)/.exec(sdp)![1]!.trim(),
  ]);
  const fragment = new URL(link).hash.slice(1);
  const secret = Buffer.from(fragment, "base64url").subarray(0, 32);
  const secrets = [
    name,
    "Zanzibar",
    "Wilhelmina",
    "h264-aac",
    "a=candidate",
    "candidate:",
    "v=0",
    '"kind"',
    fragment,
    ...(["base64url", "base64", "hex", "latin1"] as const).map((encoding) => secret.toString(encoding).slice(0, 40)),
    ...used.filter((text) => text.length > 4), // A four-letter ufrag can turn up by chance in base64
  ];

  const messages = seen
    .filter((text) => text.startsWith("{"))
    .flatMap((text) => {
      const message = JSON.parse(text) as { t?: string; token?: string; msg?: Sealed };
      return message.t ? [message] : [];
    });
  const sealed = messages.flatMap((message) => (message.t === "relay" ? [message.msg!.ct] : []));
  expect(sealed.length).toBeGreaterThan(10);
  const everything = [...seen, ...sealed.map((text) => Buffer.from(text, "base64url").toString("latin1"))].join("\n");
  expect(secrets.filter((text) => everything.includes(text))).toEqual([]);

  test.skip(!baseURL!.includes("localhost"), "A deployed server's storage can't be read from here");
  const token = messages.find((message) => message.t === "host")!.token!;
  const stored = readAll(".wrangler/state/v3/do/wildlands-Room");
  const tokenHash = createHash("sha256").update(token).digest("base64url");
  expect(stored).toContain(tokenHash); // Shows that this looks in the right place
  expect([...secrets, token].filter((text) => stored.includes(text))).toEqual([]);
});

function readAll(folder: string): string {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => {
      try {
        return readFileSync(path, "latin1");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return ""; // Other rooms' temporary files come and go
        }
        throw error;
      }
    })
    .join("\n");
}

test.describe("room server", () => {
  const message = { v: 1, iv: "A".repeat(16), ct: "AAAA" } as const;

  test("refuses other sites and addresses that aren't rooms", async ({ baseURL }) => {
    const { origin } = new URL(baseURL!);
    const path = `/api/rooms/${randomId(16)}`;
    const upgrade = {
      Upgrade: "websocket",
      Connection: "Upgrade",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": "AAAAAAAAAAAAAAAAAAAAAA==",
    };
    expect(await statusOf(origin + path, { ...upgrade, Origin: "https://example.com" })).toBe(403);
    expect(await statusOf(origin + path, upgrade)).toBe(403);
    expect(await statusOf(`${origin}/api/rooms/short`, { ...upgrade, Origin: origin })).toBe(404);
    expect(await statusOf(origin + path, { Origin: origin })).toBe(426);
  });

  test("keeps the host's place for the host's token", async ({ baseURL }) => {
    const roomId = randomId(16);
    const early = await open(baseURL!, roomId, { t: "guest" });
    expect(await early.next()).toEqual({ t: "error", code: "not-found" });

    const token = randomId(32);
    const host = await open(baseURL!, roomId, { t: "host", token });
    expect(await host.next()).toEqual({ t: "ready", peerId: "host", hostOnline: true });
    const impostor = await open(baseURL!, roomId, { t: "host", token: randomId(32) });
    expect(await impostor.next()).toEqual({ t: "error", code: "bad-token" });

    const guest = await open(baseURL!, roomId, { t: "guest" });
    expect(await guest.next()).toMatchObject({ t: "ready", hostOnline: true });
    const again = await open(baseURL!, roomId, { t: "host", token });
    expect(await again.next()).toMatchObject({ t: "ready", peerId: "host" });
    expect(await host.closed).toBe("Replaced");
    expect(await guest.next()).toEqual({ t: "host-online" }); // And no host-offline from the one it replaced

    again.socket.close();
    expect(await guest.next()).toEqual({ t: "host-offline" });
  });

  test("passes messages only between the host and a guest", async ({ baseURL }) => {
    const roomId = randomId(16);
    const host = await open(baseURL!, roomId, { t: "host", token: randomId(32) });
    await host.next();
    const guests = [
      await open(baseURL!, roomId, { t: "guest" }),
      await open(baseURL!, roomId, { t: "guest" }),
    ] as const;
    const ids = await Promise.all(guests.map(async (guest) => ((await guest.next()) as { peerId: string }).peerId));

    guests[0].send({ t: "relay", to: ids[1]!, msg: message }); // Dropped
    guests[0].send({ t: "ice" }); // Dropped: only the host may ask
    guests[0].send({ t: "relay", to: "host", msg: message });
    expect(await host.next()).toEqual({ t: "relay", from: ids[0], msg: message });
    host.send({ t: "relay", to: ids[1]!, msg: message });
    expect(await guests[1].next()).toEqual({ t: "relay", from: "host", msg: message }); // Its first message
    host.send({ t: "relay", to: ids[0]!, msg: message });
    expect(await guests[0].next()).toEqual({ t: "relay", from: "host", msg: message }); // Its first message
    host.send({ t: "ice" });
    expect(await host.next()).toMatchObject({ t: "ice" });
    guests[0].socket.close();
    expect(await host.next()).toEqual({ t: "peer-gone", peerId: ids[0] });
  });

  test("changes hosts only as the host said, and never early", async ({ baseURL }) => {
    const roomId = randomId(16);
    const [first, second, stranger] = [randomId(32), randomId(32), randomId(32)];
    const host = await open(baseURL!, roomId, { t: "host", token: first });
    await host.next();
    const guest = await open(baseURL!, roomId, { t: "guest" });
    const { peerId } = (await guest.next()) as { peerId: string };
    const other = await open(baseURL!, roomId, { t: "guest" });
    await other.next();

    // Guests can't choose themselves, and nobody can take over while the host is there
    guest.send({ t: "heirs", hashes: [await hashToken(second)] });
    guest.send({ t: "transfer", to: peerId, hash: await hashToken(second) });
    guest.send({ t: "end" });
    host.send({ t: "transfer", to: peerId, hash: await hashToken(second) }); // Not one of the heirs yet
    host.send({ t: "heirs", hashes: [await hashToken(second)] });
    guest.send({ t: "claim", token: second });
    host.send({ t: "ice" });
    expect(await host.next()).toMatchObject({ t: "ice" }); // Its first message since it joined

    host.socket.close();
    expect(await guest.next()).toEqual({ t: "host-offline" });
    expect(await other.next()).toEqual({ t: "host-offline" });
    guest.send({ t: "claim", token: second });
    await new Promise((resolve) => setTimeout(resolve, TAKEOVER_AFTER - 3000));
    guest.send({ t: "claim", token: second });
    await new Promise((resolve) => setTimeout(resolve, 4000));
    other.send({ t: "claim", token: stranger });
    guest.send({ t: "claim", token: second });
    expect(await guest.next()).toMatchObject({ t: "claimed", heirs: expect.arrayContaining([await hashToken(first)]) }); // Once, so both early tries were refused

    const late = await open(baseURL!, roomId, { t: "host", token: first });
    expect(await late.next()).toEqual({ t: "error", code: "bad-token" });
    const next = await open(baseURL!, roomId, { t: "host", token: second });
    expect(await next.next()).toMatchObject({ t: "ready", peerId: "host" });
    expect(await other.next()).toEqual({ t: "host-online" }); // Its first message since the host left

    next.send({ t: "end" });
    expect(await next.next()).toEqual({ t: "ended" });
    await expect(async () => {
      const visitor = await open(baseURL!, roomId, { t: "guest" });
      expect(await visitor.next()).toEqual({ t: "error", code: "not-found" });
    }).toPass();
  });

  test("a host who goes silent without hanging up counts as gone, but not one who says they're there", async ({
    baseURL,
  }) => {
    test.setTimeout(SILENT_AFTER + 60_000);
    const heir = randomId(32);
    const rooms = await Promise.all(
      [true, false].map(async (staysAlive) => {
        const roomId = randomId(16);
        const host = await open(baseURL!, roomId, { t: "host", token: randomId(32) });
        await host.next();
        host.send({ t: "heirs", hashes: [await hashToken(heir)] });
        host.socket.send(ALIVE);
        const guest = await open(baseURL!, roomId, { t: "guest" });
        await guest.next();
        return { staysAlive, host, guest };
      }),
    );
    const [alive, silent] = rooms as [(typeof rooms)[0], (typeof rooms)[0]];
    await new Promise((resolve) => setTimeout(resolve, SILENT_AFTER - 5000));
    alive.host.socket.send(ALIVE);
    silent.guest.send({ t: "claim", token: heir }); // Too early
    await new Promise((resolve) => setTimeout(resolve, 7000));
    rooms.forEach(({ guest }) => guest.send({ t: "claim", token: heir }));
    expect(await silent.guest.next()).toMatchObject({ t: "claimed" });
    expect(await silent.host.closed).toBe("Silent");
    alive.host.socket.close();
    expect(await alive.guest.next()).toEqual({ t: "host-offline" }); // And no claim before it
  });

  test("limits message size, message rate and sockets", async ({ baseURL }) => {
    const roomId = randomId(16);
    const host = await open(baseURL!, roomId, { t: "host", token: randomId(32) });
    await host.next();

    const large = await open(baseURL!, roomId, { t: "guest" });
    await large.next();
    large.socket.send("é".repeat(33 * 1024)); // Under 64 K characters, over 64 KB
    expect(await large.next()).toEqual({ t: "error", code: "too-large" });

    const fast = await open(baseURL!, roomId, { t: "guest" });
    await fast.next();
    for (let i = 0; i < 110; i++) {
      fast.send({ t: "ice" }); // Enough to pass 50 in one second even if they straddle two
    }
    expect(await fast.next()).toEqual({ t: "error", code: "rate-limited" });
    await Promise.all([large.closed, fast.closed]);

    const guests = await Promise.all(
      Array.from({ length: SERVER_MAX_SOCKETS - 1 }, () => open(baseURL!, roomId, { t: "guest" })),
    );
    await Promise.all(guests.map(async (guest) => expect(await guest.next()).toMatchObject({ t: "ready" })));
    const extra = await open(baseURL!, roomId, { t: "guest" });
    expect(await extra.next()).toEqual({ t: "error", code: "busy" });
    [host, ...guests].forEach(({ socket }) => socket.close());
  });

  test("isn't blocked by connections that never say who they are", async ({ baseURL }) => {
    const roomId = randomId(16);
    const url = `${baseURL!.replace("http", "ws")}/api/rooms/${roomId}`;
    const silent = Array.from(
      { length: SERVER_MAX_SOCKETS + SERVER_SPARE_SOCKETS },
      () => new WebSocket(url, { headers: { Origin: baseURL! } } as unknown as string[]),
    );
    await Promise.all(silent.map((socket) => new Promise((resolve) => (socket.onopen = resolve))));
    const host = { t: "host", token: randomId(32) } as const;
    expect(await (await open(baseURL!, roomId, host)).next()).toEqual({ t: "error", code: "busy" });
    await new Promise((resolve) => setTimeout(resolve, HELLO_LIMIT + 500));
    expect(await (await open(baseURL!, roomId, host)).next()).toMatchObject({ t: "ready" });
  });

  test("hangs up on someone who never says who they are", async ({ baseURL }) => {
    const url = `${baseURL!.replace("http", "ws")}/api/rooms/${randomId(16)}`;
    const socket = new WebSocket(url, { headers: { Origin: baseURL! } } as unknown as string[]);
    const closed = new Promise<CloseEvent>((resolve) => (socket.onclose = resolve));
    expect((await closed).reason).toBe("Silent");
  });

  test("forgets a room some time after everyone has left", async ({ baseURL }) => {
    test.skip(!baseURL!.includes("localhost"), "A deployed server takes 24 hours");
    const roomId = randomId(16);
    const token = randomId(32);
    const host = await open(FORGETFUL, roomId, { t: "host", token });
    await host.next();
    host.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const back = await open(FORGETFUL, roomId, { t: "host", token });
    expect(await back.next()).toMatchObject({ t: "ready" });
    await new Promise((resolve) => setTimeout(resolve, 2000)); // Someone's here, so the room stays
    expect(await (await open(FORGETFUL, roomId, { t: "guest" })).next()).toMatchObject({ t: "ready" });

    const other = randomId(16);
    const left = await open(FORGETFUL, other, { t: "host", token });
    await left.next();
    left.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(await (await open(FORGETFUL, other, { t: "guest" })).next()).toEqual({ t: "error", code: "not-found" });
  });
});

/** A plain connection to the room server that says `hello` first. */
async function open(site: string, roomId: string, hello: ToServer) {
  // Node accepts headers here, which the browser types don't know about
  const options = { headers: { Origin: new URL(site).origin } } as unknown as string[];
  const socket = new WebSocket(`${site.replace(/^http/, "ws")}/api/rooms/${roomId}`, options);
  const received: FromServer[] = [];
  const waiting: ((message: FromServer) => void)[] = [];
  socket.onmessage = ({ data }) => {
    if (data === ALIVE_ANSWER) {
      return;
    }
    const message = JSON.parse(data as string) as FromServer;
    const next = waiting.shift();
    next ? next(message) : received.push(message);
  };
  const closed = new Promise<string>((resolve) => (socket.onclose = ({ reason }) => resolve(reason)));
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const send = (message: ToServer) => socket.send(JSON.stringify(message));
  send(hello);
  const next = () =>
    new Promise<FromServer>((resolve) => (received.length > 0 ? resolve(received.shift()!) : waiting.push(resolve)));
  return { socket, send, next, closed };
}

/** The status of a refused connection. `fetch` won't send these headers. */
async function statusOf(url: string, headers: Record<string, string>): Promise<number | undefined> {
  const { request } = url.startsWith("https") ? await import("node:https") : await import("node:http");
  return new Promise((resolve, reject) => {
    request(url, { headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    })
      .on("error", reject)
      .end();
  });
}
