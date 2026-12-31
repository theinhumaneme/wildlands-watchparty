import { SAVED_ROOM_LIFETIME } from "../../shared/constants";
import type { Bytes } from "../../shared/bytes";
import type { ChatMessage, Film } from "../../shared/control";
import type { SubtitleLine, SubtitleTrack, Tracks } from "../../shared/tracks";
import { createSigningKeys } from "./keys";

const DATABASE = "wildlands";
const VERSION = 2;
type StoreName = "guest-keys" | "host-rooms";

/** What the host chose for everyone. */
export interface SavedSettings extends Pick<Tracks, "hostAudio" | "hostSubtitles" | "hostTuning"> {
  /** From the subtitle files that the host added. */
  addedTracks: SubtitleTrack[];
  addedLines: readonly SubtitleLine[];
}

/** Everything the host needs to carry on with a room after a refresh. */
export interface SavedRoom {
  roomId: string;
  roomSecret: Bytes;
  keys: CryptoKeyPair;
  /** Proves to the room server that this is the host. */
  token: string;
  /** The host's name. */
  name: string;
  film: Film;
  position: number;
  approvedKeys: string[];
  chat?: readonly ChatMessage[];
  /** Rooms saved by an older version of this page don't have it. */
  settings?: SavedSettings;
  savedAt: number;
}

/**
 * This browser's key for a room, made on the first visit. Keeping it is what lets an approved guest come back without
 * asking. If the browser won't store it, the key lasts until the page closes.
 */
export async function guestKeysFor(roomId: string): Promise<CryptoKeyPair> {
  try {
    const store = await openStore("guest-keys");
    const stored = await finish<CryptoKeyPair | undefined>(store("readonly").get(roomId));
    if (stored) {
      return stored;
    }
    const keys = await createSigningKeys();
    await finish(store("readwrite").put(keys, roomId));
    return keys;
  } catch (error) {
    console.warn("[store] this browser won't keep the room key", error);
    return createSigningKeys();
  }
}

export async function saveRoom(room: SavedRoom): Promise<void> {
  const store = await openStore("host-rooms");
  await finish(store("readwrite").put(room, room.roomId));
}

export async function deleteRoom(roomId: string): Promise<void> {
  const store = await openStore("host-rooms");
  await finish(store("readwrite").delete(roomId));
}

/** The room this browser hosted last, unless it ended or is too old. */
export async function lastRoom(): Promise<SavedRoom | undefined> {
  const store = await openStore("host-rooms");
  const rooms = await finish<SavedRoom[]>(store("readonly").getAll());
  const isOld = ({ savedAt }: SavedRoom) => Date.now() - savedAt > SAVED_ROOM_LIFETIME;
  await Promise.all(rooms.filter(isOld).map(({ roomId }) => deleteRoom(roomId)));
  return rooms.filter((room) => !isOld(room)).sort((a, b) => b.savedAt - a.savedAt)[0];
}

async function openStore(name: StoreName): Promise<(mode: IDBTransactionMode) => IDBObjectStore> {
  const request = indexedDB.open(DATABASE, VERSION);
  request.onupgradeneeded = () => {
    for (const store of ["guest-keys", "host-rooms"] satisfies StoreName[]) {
      if (!request.result.objectStoreNames.contains(store)) {
        request.result.createObjectStore(store);
      }
    }
  };
  const database = await finish(request);
  database.onversionchange = () => database.close(); // Another tab has a newer version of this page
  return (mode) => database.transaction(name, mode).objectStore(name);
}

function finish<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
