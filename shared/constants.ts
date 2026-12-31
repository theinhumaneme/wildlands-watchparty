/** Skip and rewind buttons, in seconds. */
export const SKIP_STEP = 10;
/** Quick repeated skips within this time, in milliseconds, become one action. */
export const SKIP_MERGE = 300;
/** Closer than this to the room's position, in seconds, is close enough. */
export const DRIFT_IGNORE = 0.08;
/** Above this distance from the room's position, in seconds, jump. Between the two, change speed. */
export const DRIFT_JUMP = 1;
/** Largest change of speed. */
export const DRIFT_SPEED = 0.05;
/** How long a stall lasts before it's reported, in milliseconds. */
export const STALL_DELAY = 500;
/** Film loaded ahead before someone is ready again, in seconds. */
export const RESUME_BUFFER = 5;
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
export const ROOM_SIZE = 10;
/** Longest name, in characters. */
export const NAME_MAX = 40;
/** How long someone turned away must wait before asking again, in milliseconds. */
export const DENIED_WAIT = 60_000;
/** How long a connection may be interrupted before the host starts a new one, in milliseconds. */
export const DISCONNECTED_LIMIT = 5000;

/** Longest chat message, in characters, how many are kept, and how many one person may send in a while. */
export const CHAT_MAX = 1000;
export const CHAT_KEPT = 200;
export const CHAT_BURST = 5;
export const CHAT_BURST_TIME = 5000;
/** Longest subtitle line, in characters, and most bytes of them in one message. */
export const SUBTITLE_LINE_MAX = 2000;
export const CUES_BATCH_BYTES = 47 * 1024;
/** Settings for sound and subtitles: `start` is the usual value, and `step` is what a button changes. */
export const TUNING = {
  /** Seconds to play the sound later than the film says, or earlier if negative. */
  audioDelay: { start: 0, min: -10, max: 10, step: 0.05 },
  /** The same for subtitles. */
  subtitleDelay: { start: 0, min: -60, max: 60, step: 0.1 },
  /** Percent of the usual size. */
  subtitleSize: { start: 100, min: 50, max: 300, step: 10 },
  /** Percent of the way up the picture. */
  subtitlePosition: { start: 5, min: 0, max: 100, step: 5 },
} as const;
/** How long the sound waits for another change of its delay, in milliseconds. Each one loads the film again. */
export const DELAY_MERGE = 400;
/** How often stats are sent, in milliseconds, and the time that speeds are measured over. */
export const STATS_INTERVAL = 2000;
export const SPEED_WINDOW = 5000;
/** How long a new connection may take before it's given up on, in milliseconds. */
export const CONNECT_LIMIT = 20_000;
/** How often the host saves the room, in milliseconds, and how long a saved room can be picked up again. */
export const SAVE_INTERVAL = 5000;
export const SAVED_ROOM_LIFETIME = 24 * 60 * 60 * 1000;

/** Room server limits. */
/** Twice a full room, because people coming back can be there twice for a moment, and as many who are waiting. */
export const SERVER_MAX_SOCKETS = 40;
export const SERVER_MAX_MESSAGE = 64 * 1024;
export const SERVER_MAX_PER_SECOND = 50;
/** How long the server remembers an empty room, in milliseconds. */
export const ROOM_LIFETIME = 24 * 60 * 60 * 1000;
/** How long a host has to be gone before someone else in the room may take over, in milliseconds. */
export const TAKEOVER_AFTER = 30_000;
/**
 * How often everyone tells the server that they're still there, and after how long without that a host counts as gone,
 * in milliseconds. Browsers may slow the timers of a hidden page down to once a minute.
 */
export const ALIVE_INTERVAL = 10_000;
export const SILENT_AFTER = 75_000;
/** The most hosts in a row that one room can have had, and the most people who may take over. */
export const CHAIN_MAX = 20;
export const HEIRS_MAX = 50;
