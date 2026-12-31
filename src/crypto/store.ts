import { SAVE_IDLE_INTERVAL, SAVED_ROOM_LIFETIME } from "../../shared/constants";
import type { Approved, ChatMessage, Film } from "../../shared/control";
import type { Mandate } from "../../shared/signaling";
import type { SubtitleLine, SubtitleTrack, Tracks, Tuning } from "../../shared/tracks";
import type { LinkSecrets } from "./keys";

const DATABASE = "wildlands";
const VERSION = 3;
const ROOMS = "rooms";

/** What the host chose for everyone, for one film. */
export interface FilmSettings extends Pick<Tracks, "hostAudio" | "hostSubtitles" | "hostTuning"> {
  /** From the subtitle files that the host added. */
  addedTracks: SubtitleTrack[];
  addedLines: readonly SubtitleLine[];
}

/** Everything this browser needs to come back to a room, as its host or as a member. */
export interface SavedRoom {
  roomId: string;
  secrets: LinkSecrets;
  /** Identify this person in the room. The private key can't be read. */
  keys: CryptoKeyPair;
  /** Proves to the room server that this is the host, for as long as they are. */
  token: string;
  name: string;
  isHost: boolean;
  /** The public key of the host when this person was last in the room, to notice that it's someone else. */
  hostKey?: string;
  /** Whether they've been let in. */
  isIn: boolean;
  /** Why this person may host the room. Empty until a host has allowed it. */
  chain: Mandate[];
  approved: Approved[];
  /** The public keys of those who were put out and not let in again. */
  removed?: string[];
  chat: readonly ChatMessage[];
  tuning: Tuning;
  /** The last film this person showed as the host. */
  film?: { film: Film; position: number; settings: FilmSettings } | undefined;
  savedAt: number;
}

/** Problems are only logged: without storage the room works until the page closes. */
export async function saveRoom(room: SavedRoom): Promise<void> {
  try {
    const store = await openStore();
    await finish(store("readwrite").put({ ...room, savedAt: Date.now() }, room.roomId));
  } catch (error) {
    console.warn("[store] this browser won't save the room", error);
  }
}

/** Saves only once the film has moved on, or after a while. */
export function whenMoved(position: () => number, save: () => unknown): () => void {
  let last: number | undefined;
  let savedAt = -Infinity;
  return () => {
    if (position() !== last || performance.now() - savedAt >= SAVE_IDLE_INTERVAL) {
      last = position();
      savedAt = performance.now();
      save();
    }
  };
}

export async function deleteRoom(roomId: string): Promise<void> {
  const store = await openStore();
  await finish(store("readwrite").delete(roomId));
}

export const savedRoom = async (roomId: string): Promise<SavedRoom | undefined> =>
  (await savedRooms()).find((room) => room.roomId === roomId);

/** The room this browser was in last, unless it ended or is too old. */
export const lastRoom = async (): Promise<SavedRoom | undefined> => (await savedRooms()).find(({ isIn }) => isIn);

/** Newest first. Forgets those that are too old. */
async function savedRooms(): Promise<SavedRoom[]> {
  const store = await openStore();
  const rooms = await finish<SavedRoom[]>(store("readonly").getAll());
  const isOld = ({ savedAt }: SavedRoom) => Date.now() - savedAt > SAVED_ROOM_LIFETIME;
  await Promise.all(rooms.filter(isOld).map(({ roomId }) => deleteRoom(roomId)));
  return rooms.filter((room) => !isOld(room)).sort((a, b) => b.savedAt - a.savedAt);
}

async function openStore(): Promise<(mode: IDBTransactionMode) => IDBObjectStore> {
  const request = indexedDB.open(DATABASE, VERSION);
  request.onupgradeneeded = () => {
    for (const old of [...request.result.objectStoreNames]) {
      request.result.deleteObjectStore(old); // Rooms from before they could change hosts don't work any more
    }
    request.result.createObjectStore(ROOMS);
  };
  const database = await finish(request);
  database.onversionchange = () => database.close(); // Another tab has a newer version of this page
  return (mode) => database.transaction(ROOMS, mode).objectStore(ROOMS);
}

function finish<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
