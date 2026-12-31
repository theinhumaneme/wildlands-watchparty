import { beforeAll, describe, expect, it } from "vitest";
import { fromBase64Url, randomBytes, toBase64Url } from "../../shared/bytes";
import type { Mandate, Sealed } from "../../shared/signaling";
import {
  createSigningKeys,
  deriveSignalingKey,
  exportPublicKey,
  extendChain,
  formatFragment,
  hashPublicKey,
  parseFragment,
} from "../../src/crypto/keys";
import { Sealer } from "../../src/crypto/sealing";

const ROOM = "room-1";
const secret = randomBytes(32);
let hostKeys: CryptoKeyPair;
let guestKeys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;

beforeAll(async () => {
  [hostKeys, guestKeys, otherKeys] = await Promise.all([createSigningKeys(), createSigningKeys(), createSigningKeys()]);
});

const sealer = async (
  keys: CryptoKeyPair,
  options: { host?: CryptoKeyPair; room?: string; secret?: typeof secret } = {},
) =>
  new Sealer(
    options.room ?? ROOM,
    await deriveSignalingKey(options.secret ?? secret, options.room ?? ROOM),
    keys,
    options.host && (await hashPublicKey(options.host.publicKey)),
  );

describe("changing hosts", () => {
  const publicKey = async (keys: CryptoKeyPair) => toBase64Url(await exportPublicKey(keys.publicKey));
  const first = async (): Promise<Mandate[]> => [{ pub: await publicKey(hostKeys), sig: "" }];
  const hand = async (chain: Mandate[], from: CryptoKeyPair, to: CryptoKeyPair, room = ROOM) =>
    (await extendChain(chain, from.privateKey, room, await publicKey(to)))!;
  /** Whether a guest with the room's first link listens to `keys` as the host. */
  const isHost = async (keys: CryptoKeyPair, chain?: Mandate[]) => {
    const host = new Sealer(ROOM, await deriveSignalingKey(secret, ROOM), keys, undefined, chain);
    const guest = await sealer(await createSigningKeys(), { host: hostKeys });
    return (await guest.open("host", "g1", await host.seal("host", "g1", "hi")))?.body === "hi";
  };

  it("works through any number of hosts, back to the room's creator", async () => {
    const second = await hand(await first(), hostKeys, guestKeys);
    const third = await hand(second, guestKeys, otherKeys);
    expect(await isHost(guestKeys, second)).toBe(true);
    expect(await isHost(otherKeys, third)).toBe(true);
    expect(await hand(third, otherKeys, hostKeys)).toEqual(await first()); // Doesn't grow by going back and forth
    expect(await hand(third, otherKeys, guestKeys)).toEqual(second);
  });

  it("is refused for anyone the hosts didn't choose", async () => {
    const second = await hand(await first(), hostKeys, guestKeys);
    expect(await isHost(otherKeys)).toBe(false); // No chain
    expect(await isHost(otherKeys, [])).toBe(false);
    expect(await isHost(otherKeys, second)).toBe(false); // Someone else's chain
    expect(await isHost(otherKeys, [{ pub: await publicKey(otherKeys), sig: "" }])).toBe(false); // Another creator
    expect(await isHost(otherKeys, await hand(await first(), otherKeys, otherKeys))).toBe(false); // Signed by themselves
    expect(await isHost(otherKeys, await hand(await first(), guestKeys, otherKeys))).toBe(false); // Not by the last host
    expect(await isHost(guestKeys, await hand(await first(), hostKeys, guestKeys, "room-2"))).toBe(false);
  });

  it("still refuses messages that were sent before", async () => {
    const chain = await hand(await first(), hostKeys, guestKeys);
    const key = await deriveSignalingKey(secret, ROOM);
    const guest = await sealer(otherKeys, { host: hostKeys });
    const old = await (await sealer(hostKeys)).seal("host", "g1", "old host");
    const next = await new Sealer(ROOM, key, guestKeys, undefined, chain).seal("host", "g1", "new host");
    expect((await guest.open("host", "g1", old))?.body).toBe("old host");
    expect((await guest.open("host", "g1", next))?.body).toBe("new host");
    expect(await guest.open("host", "g1", old)).toBeNull();
    expect(await guest.open("host", "g1", next)).toBeNull();
  });
});

describe("sealed messages", () => {
  it("reach the other side, both ways", async () => {
    const host = await sealer(hostKeys);
    const guest = await sealer(guestKeys, { host: hostKeys });
    const asked = await host.open("g1", "host", await guest.seal("g1", "host", "Sam ünï 👋"));
    expect(asked?.body).toBe("Sam ünï 👋");
    expect((await guest.open("host", "g1", await host.seal("host", "g1", "yes")))?.body).toBe("yes");
  });

  it("show nothing readable, and never look the same twice", async () => {
    const guest = await sealer(guestKeys);
    const [a, b] = [await guest.seal("g1", "host", "my name"), await guest.seal("g1", "host", "my name")];
    expect(JSON.stringify(a) + Buffer.from(fromBase64Url(a.ct)).toString("latin1")).not.toContain("my name");
    expect(a.ct).not.toBe(b.ct);
    expect(a.iv).not.toBe(b.iv);
  });

  it("are dropped if any part is altered", async () => {
    const host = await sealer(hostKeys);
    const message = await (await sealer(guestKeys)).seal("g1", "host", "hello");
    const flip = (text: string) => {
      const bytes = fromBase64Url(text);
      bytes[3]! ^= 1;
      return toBase64Url(bytes);
    };
    for (const altered of [
      { ...message, ct: flip(message.ct) },
      { ...message, iv: flip(message.iv) },
      { ...message, v: 2 },
      { ...message, ct: "!" },
      { iv: message.iv },
      null,
      "text",
    ]) {
      expect(await host.open("g1", "host", altered)).toBeNull();
    }
    expect(await host.open("g1", "host", message)).not.toBeNull();
  });

  it("are dropped when repeated or out of order", async () => {
    const host = await sealer(hostKeys);
    const guest = await sealer(guestKeys);
    const first = await guest.seal("g1", "host", "1");
    const second = await guest.seal("g1", "host", "2");
    expect((await host.open("g1", "host", second))?.body).toBe("2");
    expect(await host.open("g1", "host", second)).toBeNull();
    expect(await host.open("g1", "host", first)).toBeNull();
  });

  it("are dropped when the server says they're from or for someone else", async () => {
    const host = await sealer(hostKeys);
    const guest = await sealer(guestKeys, { host: hostKeys });
    const fromGuest = await guest.seal("g1", "host", "hello");
    expect(await host.open("g2", "host", fromGuest)).toBeNull();
    const toGuest = await host.seal("host", "g1", "hello");
    expect(await guest.open("host", "g2", toGuest)).toBeNull();
  });

  it("from someone posing as the host are dropped", async () => {
    const guest = await sealer(guestKeys, { host: hostKeys });
    const impostor = await sealer(otherKeys); // Has the full link, but not the host's key
    expect(await guest.open("host", "g1", await impostor.seal("host", "g1", "approved"))).toBeNull();
  });

  it("with someone else's key but not their signature are dropped", async () => {
    const guest = await sealer(guestKeys, { host: hostKeys });
    const forger = await sealer({ privateKey: otherKeys.privateKey, publicKey: hostKeys.publicKey });
    expect(await guest.open("host", "g1", await forger.seal("host", "g1", "approved"))).toBeNull();
  });

  it("from a peer that changes its key are dropped", async () => {
    const host = await sealer(hostKeys);
    expect(await host.open("g1", "host", await (await sealer(guestKeys)).seal("g1", "host", "1"))).not.toBeNull();
    expect(await host.open("g1", "host", await (await sealer(otherKeys)).seal("g1", "host", "2"))).toBeNull();
  });

  it("from another room or link are dropped", async () => {
    const host = await sealer(hostKeys);
    for (const options of [{ room: "room-2" }, { secret: randomBytes(32) }]) {
      const outsider = await sealer(guestKeys, options);
      expect(await host.open("g1", "host", (await outsider.seal("g1", "host", "hi")) as Sealed)).toBeNull();
    }
  });
});

describe("keys and links", () => {
  it("never let the private key out", async () => {
    await expect(crypto.subtle.exportKey("pkcs8", guestKeys.privateKey)).rejects.toThrow();
  });

  it("survive a round trip through the link", async () => {
    const secrets = { roomSecret: secret, hostKeyHash: await hashPublicKey(hostKeys.publicKey) };
    expect(parseFragment(`#${formatFragment(secrets)}`)).toEqual(secrets);
  });

  it.each(["", "#", "#abc", "#not base64!", `#${"A".repeat(200)}`])("reject the incomplete link %j", (fragment) => {
    expect(parseFragment(fragment)).toBeNull();
  });
});
