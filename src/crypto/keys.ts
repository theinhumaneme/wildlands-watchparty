import { fromBase64Url, sha256, toBase64Url, utf8, type Bytes } from "../../shared/bytes";

const SIGNING = { name: "ECDSA", namedCurve: "P-256" };
const SIGNATURE = { name: "ECDSA", hash: "SHA-256" };

/** A signing key pair. The private key can't be read, even by this page. */
export const createSigningKeys = (): Promise<CryptoKeyPair> =>
  crypto.subtle.generateKey(SIGNING, false, ["sign", "verify"]);

export const exportPublicKey = async (key: CryptoKey): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.exportKey("spki", key));

export const importPublicKey = (spki: Bytes): Promise<CryptoKey> =>
  crypto.subtle.importKey("spki", spki, SIGNING, true, ["verify"]);

export const sign = async (key: CryptoKey, text: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.sign(SIGNATURE, key, utf8(text)));

export const verify = (key: CryptoKey, signature: Bytes, text: string): Promise<boolean> =>
  crypto.subtle.verify(SIGNATURE, key, signature, utf8(text));

/** The key that seals setup messages. Everyone with the full link can derive it, and nobody else. */
export async function deriveSignalingKey(roomSecret: Bytes, roomId: string): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey("raw", roomSecret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: utf8(roomId), info: utf8("watchparty/v1/signaling") },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** The part of a room's link after the #, which browsers never send to the server. */
export interface LinkSecrets {
  roomSecret: Bytes;
  /** SHA-256 of the host's public key, so nobody else with the link can pose as the host. */
  hostKeyHash: Bytes;
}

const SECRET_BYTES = 32;

export function formatFragment({ roomSecret, hostKeyHash }: LinkSecrets): string {
  return toBase64Url(new Uint8Array([...roomSecret, ...hostKeyHash]));
}

/** Returns null if the link is incomplete. */
export function parseFragment(fragment: string): LinkSecrets | null {
  try {
    const bytes = fromBase64Url(fragment.replace(/^#/, ""));
    return bytes.length === SECRET_BYTES * 2
      ? { roomSecret: bytes.slice(0, SECRET_BYTES), hostKeyHash: bytes.slice(SECRET_BYTES) }
      : null;
  } catch {
    return null;
  }
}

export const hashPublicKey = async (key: CryptoKey): Promise<Bytes> => sha256(await exportPublicKey(key));
