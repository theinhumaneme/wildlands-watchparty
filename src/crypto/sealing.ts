import { fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from "../../shared/bytes";
import { isInner, isSealed, type Inner, type Mandate, type Sealed } from "../../shared/signaling";
import { parseJson } from "../../shared/validate";
import { exportPublicKey, importPublicKey, isValidChain, sign, verify } from "./keys";

const VERSION = 1;
const IV_BYTES = 12;

export interface Opened {
  body: string;
  /** The sender's public key, as base64url. It identifies them, whatever peer ID the server gives them. */
  key: string;
}

/**
 * Seals messages so that the server can pass them on but not read, change, repeat or redirect them.
 *
 * With `creatorKeyHash`, only messages from the room's creator are accepted, and from hosts with a chain of signatures
 * that starts there. Without it, each peer is held to the first key it uses.
 */
export class Sealer {
  /** The last number each peer used with each key. Only `host` can have several, when someone else becomes the host. */
  private readonly last = new Map<string, Map<string, number>>();
  /** Chains already checked, as JSON. */
  private readonly validChains = new Set<string>();
  private seq = 0;
  private publicKey?: string;

  constructor(
    private readonly roomId: string,
    private readonly signalingKey: CryptoKey,
    private readonly keys: CryptoKeyPair,
    private readonly creatorKeyHash?: Bytes,
    /** Goes along with everything a host says, unless they created the room. */
    private readonly chain?: Mandate[],
    /** Can still turn down a host whose chain is valid. */
    private readonly accepts: (key: string, chain: Mandate[]) => boolean = () => true,
  ) {}

  async seal(from: string, to: string, body: string): Promise<Sealed> {
    // Based on the time, so it still goes up after a refresh
    const seq = (this.seq = Math.max(this.seq + 1, Date.now()));
    this.publicKey ??= toBase64Url(await exportPublicKey(this.keys.publicKey));
    const signature = await sign(this.keys.privateKey, this.signedText(from, to, seq, body));
    const inner: Inner = { seq, body, pub: this.publicKey, sig: toBase64Url(signature), chain: this.chain };
    const iv = randomBytes(IV_BYTES);
    const ciphertext = await crypto.subtle.encrypt(
      this.cipher(iv, from, to),
      this.signalingKey,
      utf8(JSON.stringify(inner)),
    );
    return { v: VERSION, iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ciphertext)) };
  }

  /** Returns null for any message that must be dropped. Calls for one sender must not overlap. */
  async open(from: string, to: string, sealed: unknown): Promise<Opened | null> {
    try {
      if (!isSealed(sealed)) {
        return null;
      }
      const plaintext = await crypto.subtle.decrypt(
        this.cipher(fromBase64Url(sealed.iv), from, to),
        this.signalingKey,
        fromBase64Url(sealed.ct),
      );
      const inner = parseJson(new TextDecoder().decode(plaintext), isInner);
      const last = this.last.get(from) ?? new Map<string, number>();
      if (!inner || inner.seq <= (last.get(inner.pub) ?? -1) || !(await this.isExpectedKey(from, inner))) {
        return null;
      }
      const key = await importPublicKey(fromBase64Url(inner.pub));
      if (!(await verify(key, fromBase64Url(inner.sig), this.signedText(from, to, inner.seq, inner.body)))) {
        return null;
      }
      this.last.set(from, last.set(inner.pub, inner.seq));
      return { body: inner.body, key: inner.pub };
    } catch {
      return null; // Decryption failed, or a key or signature is malformed
    }
  }

  /** Forgets a peer that left. The server never uses its ID again. */
  forget(peerId: string): void {
    this.last.delete(peerId);
  }

  private async isExpectedKey(from: string, { pub, chain = [{ pub, sig: "" }] }: Inner): Promise<boolean> {
    if (!this.creatorKeyHash) {
      return this.last.get(from)?.has(pub) ?? true;
    }
    const text = JSON.stringify([pub, chain]);
    if (!this.validChains.has(text) && (await isValidChain(chain, this.creatorKeyHash, this.roomId, pub))) {
      this.validChains.add(text);
    }
    return this.validChains.has(text) && this.accepts(pub, chain);
  }

  private signedText(from: string, to: string, seq: number, body: string): string {
    return `watchparty/v1|${this.roomId}|${from}|${to}|${seq}|${body}`;
  }

  private cipher(iv: Bytes, from: string, to: string): AesGcmParams {
    return { name: "AES-GCM", iv, additionalData: utf8(`${VERSION}|${this.roomId}|${from}|${to}`) };
  }
}
