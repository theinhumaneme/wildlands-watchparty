/** Skip and rewind buttons, in seconds. */
export const SKIP_STEP = 10;
/** Quick repeated skips within this time, in milliseconds, become one action. */
export const SKIP_MERGE = 300;
/** Closer than this to the room's position, in seconds, is close enough. */
export const DRIFT_IGNORE = 0.08;
/** Above this distance from the room's position, in seconds, jump. Between the two, change speed. */
export const DRIFT_JUMP = 1;
/** The same when the film has been paused. */
export const DRIFT_PAUSED = 0.3;
/** Largest change of speed. */
export const DRIFT_SPEED = 0.05;
/** How long a stall lasts before it's reported, in milliseconds. */
export const STALL_DELAY = 900;
/** Film loaded ahead before someone is ready again, in seconds. */
export const RESUME_BUFFER = 5;
/** Film loaded ahead of the playhead: whichever limit is reached first. */
export const BUFFER_AHEAD_SECONDS = 30;
export const BUFFER_AHEAD_BYTES = 80 * 1024 * 1024;
/** Film that can be played at once is loaded at least this far ahead, in seconds, up to this many bytes. */
export const PLAYABLE_AHEAD = 10;
export const BUFFER_AHEAD_MOST = 2 * BUFFER_AHEAD_BYTES;
/** The same while the film waits for someone, so that they get the upload first. More than `AHEAD_LOW`. */
export const WAITING_AHEAD_SECONDS = 12;
/** Film kept behind the playhead, in seconds. */
export const BUFFER_BEHIND = 30;

/** How long opening a film may go without any progress before it says so, in milliseconds. */
export const STUCK_AFTER = 15_000;

/** Largest range one film request may ask for. */
export const FILM_MAX_REQUEST = 8 * 1024 * 1024;
/** Film requests a guest may have open at once. */
export const FILM_MAX_OPEN = 16;
/** The same for one guest over all their connections. */
export const FILM_MAX_OPEN_GUEST = 128;
/** Batches of fingerprints that one guest can be waiting for. */
export const PRINTS_MAX_OPEN = 32;
/** Guests pass the film on in pieces of this size, and check each one. */
export const PIECE = 256 * 1024;
/** Pieces asked for at once from the host and from a guest, and read ahead of what's needed. */
export const PIECES_OPEN = 8;
export const PIECES_OPEN_GUEST = 4;
export const PIECES_AHEAD = 4;
/** For guests far away, for whom the film comes over several connections. */
export const PIECES_AHEAD_FAR = 8;
/** Pieces kept for passing on, in bytes, and by those who don't. */
export const PIECES_KEPT = 64 * 1024 * 1024;
export const PIECES_KEPT_ALONE = 32 * 1024 * 1024;
/** How long a guest who owes a piece may send nothing before someone else is asked, and how long they're then left alone, in ms. */
export const PIECE_LIMIT = 3000;
export const PIECE_REST = 10_000;
/** How often a guest who is still fetching a piece says so, and how long that helps, in milliseconds. */
export const FETCHING_INTERVAL = 1000;
export const FETCHING_LIMIT = 10_000;
/** Fingerprints of pieces that are sent at once. */
export const PRINTS_BATCH = 32;
/** The most people one guest passes the film on to, and how many others each guest can fall back on. */
export const HELPS_MAX = 2;
export const BACKUPS = 2;
/** Seconds loaded ahead below which someone isn't getting the film fast enough, and above which they are. */
export const AHEAD_LOW = 10;
export const AHEAD_GOOD = 15;
/** How long a guest has to do well before helping one more, and rests after not keeping up, in milliseconds. */
export const HELP_GROW = 15_000;
export const HELP_REST = 60_000;
/**
 * Extra connections for guests who are this many milliseconds away, there and back: one for every `LANE_SPACING` of
 * them, from `LANES_MIN` up to `LANES_MAX`. After one fails, new ones wait for `LANE_REST` milliseconds.
 */
export const LANES_FROM = 25;
export const LANES_MIN = 4;
export const LANE_SPACING = 16;
export const LANES_MAX = 16;
/** The most of them for all guests together, because each costs the host some work. */
export const LANES_IN_ROOM = 64;
/** Some are closed only once the distance is this much shorter than what they were opened for. */
export const LANES_KEPT = 0.6;
export const LANE_REST = 10_000;
/** How long the usual connection is kept free for setting them up, in milliseconds. */
export const LANES_SETUP = 5000;
/** Bytes asked for at once over one of them, which fit in one message, and how many of these can be on their way. */
export const LANE_PART = 16 * 1024;
export const LANE_OPEN = 4;
/** How often the host may turn down a part before that's an error, and how long to wait after each, in milliseconds. */
export const LANE_TRIES = 10;
export const LANE_PAUSE = 200;
/** Limits for how long such a part may take before it's asked for again over another, in milliseconds. */
export const LANE_PATIENCE_MIN = 500;
export const LANE_PATIENCE_MAX = 5000;
/** After this long without anything from anyone, a part is asked for once more, in milliseconds. */
export const LANE_SILENT = 10_000;
/** The most that guests are told to get at once for opening a film, in bytes and in separate ranges. */
export const OPENING_LIMIT = 16 * 1024 * 1024;
export const OPENING_RANGES = 16;
/** Film bytes carried by one data channel message. Stays under every browser's message size limit. */
export const FILM_CHUNK = 60 * 1024;
/** Stop sending above this much unsent data, and resume below the lower mark. */
export const FILM_HIGH_WATER = 256 * 1024;
export const FILM_LOW_WATER = 128 * 1024;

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
/** Bytes of subtitles in line to be sent at any time, so that what keeps everyone together never waits long. */
export const CUES_IN_LINE = 16 * 1024;
/** Largest subtitle file, in bytes, and how much text there can be for one film, in characters. */
export const SUBTITLE_FILE_MAX = 10 * 1024 * 1024;
export const SUBTITLES_MAX = 30_000_000;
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
/** While the film stands still it's saved this often, so that it doesn't get old. */
export const SAVE_IDLE_INTERVAL = 5 * 60 * 1000;
export const SAVED_ROOM_LIFETIME = 24 * 60 * 60 * 1000;

/** Room server limits. */
/** Twice a full room, because people coming back can be there twice for a moment, and as many who are waiting. */
export const SERVER_MAX_SOCKETS = 40;
/** How long a connection may take to say who it is, in milliseconds, and how many more of those there can be at once. */
export const HELLO_LIMIT = 10_000;
export const SERVER_SPARE_SOCKETS = 10;
/** How long the host waits for the server to end the room, in milliseconds. */
export const END_LIMIT = 5000;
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
