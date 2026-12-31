import { hashToken, randomBytes, randomId, toBase64Url } from "../../shared/bytes";
import { USUAL_TUNING } from "../../shared/tracks";
import { createSigningKeys, exportPublicKey, formatFragment, hashPublicKey, type LinkSecrets } from "../crypto/keys";
import { savedRoom, type SavedRoom } from "../crypto/store";

/** A new room, with whoever creates it as the host. */
export async function newRoom(name: string): Promise<SavedRoom> {
  const keys = await createSigningKeys();
  const key = toBase64Url(await exportPublicKey(keys.publicKey));
  const secrets = { roomSecret: randomBytes(32), hostKeyHash: await hashPublicKey(keys.publicKey) };
  const room = blankRoom(randomId(16), secrets, name, keys);
  return {
    ...room,
    isHost: true,
    hostKey: key,
    isIn: true,
    chain: [{ pub: key, sig: "" }],
    approved: [{ key, heir: await hashToken(room.token) }],
  };
}

/** What this browser remembers of a link's room. Throws if the link isn't the one that led there before. */
export async function rememberedRoom(roomId: string, secrets: LinkSecrets): Promise<SavedRoom | undefined> {
  const saved = await savedRoom(roomId).catch((error: unknown) => {
    console.warn("[rooms] could not look for a saved room", error); // Without storage, everyone is new
  });
  if (saved && formatFragment(saved.secrets) !== formatFragment(secrets)) {
    throw new Error("This link has been changed since you were in this room. Ask the host to send it again.");
  }
  return saved ?? undefined;
}

/** The room of a link. Whoever was there before is recognized, and comes back as what they were. */
export async function roomFromLink(roomId: string, secrets: LinkSecrets, name: string): Promise<SavedRoom> {
  const saved = await rememberedRoom(roomId, secrets);
  return saved ? { ...saved, name } : blankRoom(roomId, secrets, name, await createSigningKeys());
}

const blankRoom = (roomId: string, secrets: LinkSecrets, name: string, keys: CryptoKeyPair): SavedRoom => ({
  roomId,
  secrets,
  keys,
  token: randomId(32),
  name,
  isHost: false,
  isIn: false,
  chain: [],
  approved: [],
  chat: [],
  tuning: USUAL_TUNING,
  savedAt: Date.now(),
});

export const linkTo = ({ roomId, secrets }: SavedRoom): string =>
  `${location.origin}/r/${roomId}#${formatFragment(secrets)}`;
