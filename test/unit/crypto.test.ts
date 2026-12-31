import { beforeAll, describe, expect, it } from "vitest";
import { fromBase64Url, randomBytes, toBase64Url } from "../../shared/bytes";
import type { Sealed } from "../../shared/signaling";
import {
  createSigningKeys,
  deriveSignalingKey,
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
