/** Skip and rewind buttons, in seconds. */
export const SKIP_STEP = 10;
/** Above this distance from the room's position, in seconds, jump instead of adjusting. */
export const DRIFT_JUMP = 1;
/** Film loaded ahead of the playhead: whichever limit is reached first. */
export const BUFFER_AHEAD_SECONDS = 30;
export const BUFFER_AHEAD_BYTES = 80 * 1024 * 1024;
/** Film kept behind the playhead, in seconds. */
export const BUFFER_BEHIND = 30;

/** Largest range one film request may ask for. */
export const FILM_MAX_REQUEST = 8 * 1024 * 1024;
/** Film requests a guest may have open at once. */
export const FILM_MAX_OPEN = 8;
/** Film bytes carried by one data channel message. Stays under every browser's message size limit. */
export const FILM_CHUNK = 60 * 1024;
/** Stop sending above this much unsent data, and resume below the lower mark. */
export const FILM_HIGH_WATER = 1024 * 1024;
export const FILM_LOW_WATER = 256 * 1024;

/** People in a room, including the host. */
export const ROOM_SIZE = 5;
/** Longest name, in characters. */
export const NAME_MAX = 40;
/** How long someone turned away must wait before asking again, in milliseconds. */
export const DENIED_WAIT = 60_000;
/** How long a connection may be interrupted before the host starts a new one, in milliseconds. */
export const DISCONNECTED_LIMIT = 5000;

/** Room server limits. */
export const SERVER_MAX_SOCKETS = 20;
export const SERVER_MAX_MESSAGE = 64 * 1024;
export const SERVER_MAX_PER_SECOND = 50;
/** How long the server remembers an empty room, in milliseconds. */
export const ROOM_LIFETIME = 24 * 60 * 60 * 1000;
