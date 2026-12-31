import { createSigningKeys } from "./keys";

const DATABASE = "wildlands";
const GUEST_KEYS = "guest-keys";

/**
 * This browser's key for a room, made on the first visit. Keeping it is what lets an approved guest come back without
 * asking. If the browser won't store it, the key lasts until the page closes.
 */
export async function guestKeysFor(roomId: string): Promise<CryptoKeyPair> {
  try {
    const database = await open();
    const stored = await finish<CryptoKeyPair | undefined>(keyStore(database, "readonly").get(roomId));
    if (stored) {
      return stored;
    }
    const keys = await createSigningKeys();
    await finish(keyStore(database, "readwrite").put(keys, roomId));
    return keys;
  } catch (error) {
    console.warn("[store] this browser won't keep the room key", error);
    return createSigningKeys();
  }
}

const keyStore = (database: IDBDatabase, mode: IDBTransactionMode) =>
  database.transaction(GUEST_KEYS, mode).objectStore(GUEST_KEYS);

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(GUEST_KEYS);
  return finish(request);
}

function finish<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
