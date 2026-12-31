import { fromBase64Url, sha256, toBase64Url, utf8, type Bytes } from "../../shared/bytes";
import { CHAIN_MAX } from "../../shared/constants";
import type { Mandate } from "../../shared/signaling";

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
  /** SHA-256 of the public key of the room's creator, who decides who else may host. */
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

/** What a host signs to let someone else host the room. */
const mandateText = (roomId: string, pub: string) => `wildlands/v1|may-host|${roomId}|${pub}`;

/**
 * The chain that lets `pub` host the room, made by its present host. Someone who was host before gets their old, shorter
 * chain back. Returns null if the chain would be too long.
 */
export async function extendChain(
  chain: readonly Mandate[],
  key: CryptoKey,
  roomId: string,
  pub: string,
): Promise<Mandate[] | null> {
  const before = chain.findIndex((mandate) => mandate.pub === pub);
  if (before !== -1) {
    return chain.slice(0, before + 1);
  }
  const sig = toBase64Url(await sign(key, mandateText(roomId, pub)));
  return chain.length < CHAIN_MAX ? [...chain, { pub, sig }] : null;
}

/** Whether this chain leads from the room's creator to `pub`, with every step signed by the one before. */
export async function isValidChain(
  chain: readonly Mandate[],
  creatorKeyHash: Bytes,
  roomId: string,
  pub: string,
): Promise<boolean> {
  const [creator] = chain;
  if (!creator || chain.at(-1)?.pub !== pub) {
    return false;
  }
  if (toBase64Url(await sha256(fromBase64Url(creator.pub))) !== toBase64Url(creatorKeyHash)) {
    return false;
  }
  for (const [index, mandate] of chain.slice(1).entries()) {
    const signer = await importPublicKey(fromBase64Url(chain[index]!.pub));
    if (!(await verify(signer, fromBase64Url(mandate.sig), mandateText(roomId, mandate.pub)))) {
      return false;
    }
  }
  return true;
}

export const hashPublicKey = async (key: CryptoKey): Promise<Bytes> => sha256(await exportPublicKey(key));
