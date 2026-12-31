import { CustomSource } from "mediabunny";
import { hashToken, toBase64Url } from "../../shared/bytes";
import {
  BUFFER_AHEAD_SECONDS,
  PLAYABLE_AHEAD,
  SAVE_INTERVAL,
  STATS_INTERVAL,
  STUCK_AFTER,
  TAKEOVER_AFTER,
  WAITING_AHEAD_SECONDS,
} from "../../shared/constants";
import {
  isToGuest,
  type Film,
  type ChatMessage,
  type MemberStatus,
  type Person,
  type RoomState,
  type ToHost,
} from "../../shared/control";
import { isFromHost, type FromGuest } from "../../shared/entry";
import { HOST_ID, type Mandate } from "../../shared/signaling";
import { chosen, type Choice, type Tracks, tuned, type OwnTuning } from "../../shared/tracks";
import { parseJson } from "../../shared/validate";
import { deriveSignalingKey, exportPublicKey } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { deleteRoom, saveRoom, whenMoved, type SavedRoom } from "../crypto/store";
import { testVideo } from "../media/codec";
import { FilmPlayer } from "../media/player";
import { withMessages } from "../room/chat";
import { HostClock, positionAt } from "../room/clock";
import { Entry } from "../room/entry";
import { Follower, FOLLOW_INTERVAL } from "../room/follow";
import { SubtitleLines } from "../room/lines";
import { isPhoneOrTablet } from "../device";
import { Lanes } from "./lanes";
import { Links } from "./links";
import { FilmPieces } from "./pieces";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { readLink, Speed, videoStats } from "./stats";
import { errorText, type EnterRoom, type GuestSession, type OnStatus } from "./status";

const PINGS_ON_JOIN = 5;
/** A first idea of the distance to the host is off by less than this, in milliseconds there and back. */
const FAR_FOR_SURE = 150;
/** How long to go on getting the start of a film once it's open, in milliseconds. */
const OPENING_KEPT = 5000;
const PING_INTERVAL = 10_000;
const REPEAT_REQUEST_INTERVAL = 15_000;
/** How long to let the host replace a lost connection by itself before asking to come back, in milliseconds. */
const ASK_AFTER_LOSS = 3000;
/** How often to try taking over from a host who's gone, and how long to leave it to each person who comes first. */
const CLAIM_INTERVAL = 5000;
const CLAIM_TURN = 3000;

interface Connection {
  number: number;
  /** The host's public key, as base64url. */
  hostKey: string;
  /** For connecting to other guests, so without relays. */
  iceServers: RTCIceServer[];
  peer: Peer;
  control?: RTCDataChannel;
  /** The host's clock starts over when its page is refreshed, so every connection measures it anew. */
  clock: HostClock;
  filmChannel: PromiseWithResolvers<RTCDataChannel>;
  lanes: Lanes;
}

/** What to play right now, and how. Stays in place while a lost connection is being replaced. */
interface Showing {
  film: Film;
  reader: FilmPieces;
  player: FilmPlayer;
  isStarted: boolean;
  /** How it's going until it has started. */
  status: MemberStatus;
}

/**
 * Asks to join a room, and once let in plays the film the host sends. It ends when this person becomes the host, and
 * `enter` then goes on as one.
 */
export async function joinRoom(
  room: SavedRoom,
  video: HTMLVideoElement,
  onStatus: OnStatus,
  enter: EnterRoom,
): Promise<GuestSession> {
  const { roomId, secrets, keys, token } = room;
  const ownKey = toBase64Url(await exportPublicKey(keys.publicKey));
  const heir = await hashToken(token);
  const entry = new Entry(room.name, () => Date.now());
  let connection: Connection | undefined;
  let state: RoomState | undefined;
  let showing: Showing | undefined;
  let isHostGone = false;
  let tracks: Tracks | undefined;
  /** The film that `tracks`, `lines` and the choices are for. */
  let filmId: string | undefined;
  let audioChoice: Choice = "host";
  let subtitleChoice: Choice = "host";
  let ownTuning: OwnTuning = {};
  let lines = new SubtitleLines();
  let messages: readonly ChatMessage[] = room.isIn ? room.chat : [];
  let members: readonly Person[] = [];
  let you: string | undefined;
  /** When to try taking over, while there's no connection to the host. */
  let claimAt: number | undefined;
  let isClosed = false;
  let sharing = { canHelp: !isPhoneOrTablet(), wantsHost: false };
  let links: Links | undefined;
  let passedOn = 0;
  const upload = new Speed();
  let speed = new Speed();
  let askSoon: ReturnType<typeof setTimeout> | undefined;

  const fail = (error: unknown) => onStatus({ message: errorText(error), error: true });
  const sendToHost = (message: FromGuest) => signaling.sendTo(HOST_ID, message);
  const send = (message: ToHost) => {
    if (connection?.control?.readyState === "open") {
      connection.control.send(JSON.stringify(message));
    }
  };
  const ping = () => send({ t: "ping", sentAt: performance.now() });

  const hangUp = (ended: Connection | undefined) => {
    ended?.lanes.close();
    ended?.peer.close();
  };

  const reportStatus = () => {
    if (showing) {
      send({ t: "status", film: showing.film.filmId, status: showing.isStarted ? follower.status : showing.status });
    }
  };
  const follower = new Follower(video, reportStatus);
  const followNow = () => {
    if (isHostGone) {
      video.pause();
    } else if (state && connection?.clock.isSet && showing?.isStarted && state.filmId === showing.film.filmId) {
      const now = performance.now();
      follower.tick(state, now, connection.clock.hostNow(now), showing.player.duration, document.hidden);
    }
  };
  const wantedAudio = () => (tracks ? chosen(audioChoice, tracks.hostAudio) : null);
  const playWantedDelay = () => {
    if (tracks) {
      showing?.player.setAudioDelay(tuned(ownTuning, tracks.hostTuning).audioDelay);
    }
  };
  const playWantedAudio = () => {
    playWantedDelay();
    const player = showing?.isStarted ? showing.player : undefined;
    const showAudio = () => {
      if (player && player === showing?.player) {
        onStatus({ audioPlaying: player.audioTrack, convertedAudio: player.convertedAudio });
      }
    };
    player?.setAudio(wantedAudio()).then(showAudio, fail);
  };

  /** Tracks and personal choices belong to one film. */
  const forgetTracks = () => {
    tracks = undefined;
    audioChoice = subtitleChoice = "host";
    ownTuning = { ...ownTuning, audioDelay: undefined, subtitleDelay: undefined };
    lines = new SubtitleLines();
    onStatus({ tracks, audioChoice, subtitleChoice, ownTuning, audioPlaying: undefined, scanned: 0 });
  };

  const sendStats = async () => {
    const current = connection;
    const reader = showing?.isStarted ? showing.reader : undefined;
    if (current && reader) {
      const { isRelayed, roundTrip } = await readLink(current.peer.pc);
      upload.add(performance.now(), passedOn);
      const own = { speed: speed.perSecond, isRelayed, roundTrip, from: reader.lastFrom ?? HOST_ID };
      send({
        t: "stats",
        stats: { ...videoStats(video, follower), ...own, upload: upload.perSecond },
        paces: reader.paces,
      });
    }
  };

  /** Everything needed to come back, or to go on as the host. */
  const snapshot = (): SavedRoom => {
    const settings = tracks && {
      hostAudio: tracks.hostAudio,
      hostSubtitles: tracks.hostSubtitles,
      hostTuning: tracks.hostTuning,
      addedTracks: [],
      addedLines: [],
    };
    return {
      ...room,
      chat: messages,
      tuning: tracks?.hostTuning ?? room.tuning,
      film: showing?.isStarted && settings ? { film: showing.film, position: video.currentTime, settings } : room.film,
    };
  };
  const save = (change: Partial<SavedRoom> = {}) => {
    Object.assign(room, change);
    if (!isClosed) {
      void saveRoom(snapshot());
    }
  };

  /** Keeps only what the host needs to recognize this person. */
  const forgetRoom = () => {
    messages = [];
    onStatus({ chat: undefined });
    save({ isIn: false, chain: [], approved: [], removed: [], chat: [], film: undefined });
  };
  const deleteSaved = () => {
    room.isIn = false;
    void deleteRoom(roomId).catch(() => undefined);
  };

  /** The one who's been known the longest goes first. */
  const waitForHost = (wait: number, order: number) => {
    claimAt = performance.now() + wait + Math.max(0, order) * CLAIM_TURN;
  };
  const claim = () => {
    if (
      !connection &&
      entry.asksAgain &&
      room.chain.length > 0 &&
      claimAt !== undefined &&
      performance.now() >= claimAt
    ) {
      claimAt = performance.now() + CLAIM_INTERVAL;
      signaling.claim(token); // Up to the server, which knows whether the host is really gone
    }
  };

  const timers = [
    setInterval(claim, 1000),
    setInterval(
      whenMoved(
        () => video.currentTime,
        () => room.isIn && entry.asksAgain && save(),
      ),
      SAVE_INTERVAL,
    ),
    setInterval(followNow, FOLLOW_INTERVAL),
    setInterval(() => showing && speed.add(performance.now(), showing.reader.received), FOLLOW_INTERVAL),
    setInterval(() => void sendStats(), STATS_INTERVAL),
    setInterval(ping, PING_INTERVAL),
    setInterval(() => entry.unanswered && sendToHost(entry.unanswered), REPEAT_REQUEST_INTERVAL),
  ];

  const ask = () => {
    const request = entry.ask();
    if (request) {
      // Keep saying why the last try failed while trying again
      onStatus({ entry: entry.state, ...(!isHostGone && { message: undefined, error: false }) });
      sendToHost(request);
    }
  };

  const setHostGone = (isGone: boolean) => {
    isHostGone = isGone;
    onStatus({ isHostGone });
    followNow();
  };

  /** The connection to the host is gone. Holds the film where it is until there's a new one. */
  const lost = (ended: Connection) => {
    if (connection !== ended) {
      return;
    }
    hangUp(ended);
    connection = undefined;
    setHostGone(true);
    waitForHost(
      TAKEOVER_AFTER,
      members.filter(({ id }) => id !== HOST_ID).findIndex(({ id }) => id === you),
    );
    clearTimeout(askSoon);
    askSoon = setTimeout(() => isHostGone && !connection && entry.asksAgain && ask(), ASK_AFTER_LOSS);
  };

  const leave = () => {
    clearTimeout(askSoon);
    links?.close();
    links = undefined;
    hangUp(connection);
    showing?.player.stop();
    connection = state = showing = undefined;
    isHostGone = false;
    messages = [];
    members = [];
    claimAt = undefined;
    forgetTracks();
    onStatus({
      chat: undefined,
      stats: undefined,
      entry: entry.state,
      isHostGone,
      film: undefined,
      duration: undefined,
      members: undefined,
      notice: undefined,
      message: undefined,
      error: false,
    });
  };

  /** Keeps what's loaded, because after a refresh the host may pick the same film again. */
  const putFilmAway = () => {
    video.pause();
    state = undefined;
    onStatus({ film: undefined, duration: undefined, wantPlaying: false, waitingFor: [] });
  };

  const setState = (next: RoomState) => {
    if (filmId !== undefined && filmId !== next.filmId) {
      forgetTracks();
    }
    filmId = next.filmId;
    state = next;
    onStatus({ wantPlaying: state.wantPlaying, waitingFor: state.waitingFor });
    limitAhead();
    followNow();
  };

  /** Whoever the film waits for needs the upload more than those who could go on. */
  const limitAhead = () => {
    if (showing) {
      const { waitingFor = [] } = state ?? {};
      const canSpare = waitingFor.length > 0 && !waitingFor.includes(you ?? "");
      showing.player.aheadLimit = canSpare ? WAITING_AHEAD_SECONDS : BUFFER_AHEAD_SECONDS;
    }
  };

  /** Says so when a film doesn't get anywhere while it's opened. It goes on trying. */
  const watchOpening = (opening: Showing) => {
    let received = 0;
    let movedAt = performance.now();
    const timer = setInterval(() => {
      const { reader } = opening;
      if (showing !== opening || isHostGone) {
        movedAt = performance.now(); // Being without a connection is shown already
      } else if (reader.received !== received) {
        received = reader.received;
        movedAt = performance.now();
        if (opening.status === "stuck") {
          opening.status = "checking";
          reportStatus();
          onStatus({ message: "Loading the film.", error: false });
        }
      } else if (opening.status === "checking" && performance.now() - movedAt > STUCK_AFTER) {
        opening.status = "stuck";
        reportStatus();
        fail(
          reader.isWaiting
            ? "The film isn't getting through, only the chat is. If you or the host use a VPN, turn it off and refresh the page, or try another network."
            : "This browser has stopped while opening the film. Refresh the page, or open the link in the latest Chrome.",
        );
      }
    }, 1000);
    return () => clearInterval(timer);
  };

  const showFilm = async (channel: RTCDataChannel, { clock }: Connection, film: Film) => {
    if (showing?.film.filmId === film.filmId) {
      showing.reader.attach(channel); // Reconnected: carry on with what's already loaded
      if (showing.isStarted) {
        onStatus({ film, duration: showing.player.duration });
      }
      reportStatus();
      return;
    }
    showing?.player.stop();
    follower.reset();
    speed = new Speed();
    const { filmId, size } = film;
    const reader = new FilmPieces({
      filmId,
      size,
      sources: () => links?.sources ?? [],
      lanes: () => connection?.lanes.channels ?? [],
      isFar: () => connection?.lanes.areNeeded ?? false,
      areOpening: () => connection?.lanes.areOpening ?? false,
      isHelping: () => links?.isHelping ?? false,
      askPrints: (batch) => send({ t: "prints", film: filmId, batch }),
      onBad: (id) => send({ t: "apart", id, isBad: true }),
      now: () => performance.now(),
    });
    reader.attach(channel);
    const player = new FilmPlayer({
      source: new CustomSource({
        getSize: () => reader.size,
        read: (start, end) => {
          return reader.read(start, end);
        },
        prefetchProfile: "none", // `FilmPieces` reads ahead, and not as far, which leaves more upload for others
        handleUnhandledError: (error) => {
          // A canceled read has already been dealt with by whoever canceled it
          if (!(error instanceof DOMException && error.name === "AbortError")) {
            fail(error);
          }
        },
      }),
      video,
      cancelReads: () => reader.cancelAll(),
      onError: (error) => {
        // It has stopped for good, so nobody should wait for it
        next.isStarted = false;
        next.status = "blocked";
        reportStatus();
        fail(error);
      },
    });
    const next = (showing = { film, reader, player, isStarted: false, status: "checking" } as Showing);
    limitAhead();
    reportStatus();
    onStatus({ message: "Loading the film.", error: false });
    const stopWatching = watchOpening(next);
    const opened = new AbortController();
    // Without the film's index there's no telling where other times are in it
    reader.prepare(film.opening, !state || state.position < PLAYABLE_AHEAD, opened.signal);
    try {
      await player.check(wantedAudio());
      await testVideo(player.videoKind);
      if (showing !== next) {
        return; // The film was changed again in the meantime
      }
      playWantedDelay();
      // Start loading from where the room is, instead of from the beginning
      const now = performance.now();
      await player.start(state && clock.isSet ? positionAt(state, clock.hostNow(now), player.duration) : 0);
    } catch (error) {
      if (showing === next) {
        next.status = "blocked";
        reportStatus();
        fail(error);
      }
      return;
    } finally {
      stopWatching();
      setTimeout(() => opened.abort(), OPENING_KEPT); // What isn't here yet is still wanted, by whoever plays it
    }
    if (showing === next) {
      next.isStarted = true;
      reportStatus();
      onStatus({ film, duration: player.duration, message: undefined, error: false });
      playWantedAudio(); // In case it changed in the meantime
      followNow();
    }
  };

  const connect = (hostKey: string, number: number, iceServers: RTCIceServer[]) => {
    // Numbers start over with another host
    if (connection?.hostKey === hostKey && number <= connection.number) {
      return;
    }
    hangUp(connection);
    const peer = new Peer(
      iceServers,
      (signal) => sendToHost({ kind: "signal", conn: number, signal }),
      () => {
        if (!current.control) {
          fail("Couldn't connect to the host. Trying again. This network may need a relay.");
        }
        lost(current);
      },
    );
    const current: Connection = {
      number,
      hostKey,
      iceServers: iceServers.filter(({ urls }) => [urls].flat().every((url) => url.startsWith("stun:"))),
      peer,
      clock: new HostClock(),
      filmChannel: Promise.withResolvers<RTCDataChannel>(),
      lanes: new Lanes(iceServers, send, () => showing?.reader.lanesChanged()),
    };
    connection = current;
    peer.pc.ondatachannel = ({ channel }) => {
      if (channel.label === "control") {
        current.control = channel;
        channel.onmessage = ({ data }) => connection === current && receive(data, current);
        channel.onclose = () => lost(current);
        whenOpen(channel, () => {
          for (let i = 0; i < PINGS_ON_JOIN; i++) {
            ping();
          }
          send({ t: "heir", hash: heir });
          // Some browsers have an idea of the distance already. It can be too high, so only a long one counts.
          void readLink(peer.pc).then(({ roundTrip }) => {
            if (roundTrip && roundTrip > FAR_FOR_SURE) {
              current.lanes.fit(roundTrip, members.length - 1);
            }
          });
        });
      } else if (channel.label === "film") {
        whenOpen(channel, current.filmChannel.resolve);
      }
    };
  };

  const receive = (data: unknown, from: Connection) => {
    const message = parseJson(data, isToGuest);
    switch (message?.t) {
      case "pong":
        from.clock.addPing(message.sentAt, message.hostTime, performance.now());
        from.lanes.fit(from.clock.roundTrip, members.length - 1);
        return followNow();
      case "welcome": {
        const { film } = message;
        const isNewHost = room.hostKey !== undefined && room.hostKey !== from.hostKey;
        ({ you, members } = message);
        save({ hostKey: from.hostKey });
        onStatus({
          you,
          members: message.members,
          message: isNewHost ? `${members[0]?.name} is the host now.` : undefined,
          error: false,
        });
        setHostGone(false);
        links?.close(); // The host arranges them anew
        links = new Links({
          iceServers: from.iceServers,
          send,
          current: () => showing && { film: showing.film, source: showing.reader },
          onSent: (bytes) => (passedOn += bytes),
        });
        send({ t: "sharing", ...sharing });
        if (!film || !message.state) {
          return putFilmAway();
        }
        setState(message.state);
        return void from.filmChannel.promise.then((channel) => showFilm(channel, from, film));
      }
      case "members":
        members = message.members;
        return onStatus({ members: message.members });
      case "chat":
        messages = withMessages(messages, message.messages);
        onStatus({ chat: messages });
        return save();
      case "share":
        return links?.arrange(message.from, message.to);
      case "lane":
        return from.lanes.signal(message.lane, message.signal);
      case "peer":
        return links?.signal(message.from, message.link, message.signal);
      case "prints":
        return message.film === showing?.film.filmId
          ? showing.reader.addPrints(message.batch, message.prints)
          : undefined;
      case "deputy":
        return save({ chain: message.chain, approved: message.approved, removed: message.removed ?? [] });
      case "stats":
        return onStatus({ stats: { people: message.people, upload: message.upload } });
      case "tracks":
        if (message.film === state?.filmId) {
          tracks = message.tracks;
          onStatus({ tracks });
          playWantedAudio();
        }
        return;
      case "cues":
        if (message.film === state?.filmId) {
          lines.add(message.lines);
          onStatus({ scanned: message.scanned });
        }
        return;
      case "notice":
        return onStatus({ notice: message.notice });
      case "film":
        setState(message.state);
        return void from.filmChannel.promise.then((channel) => showFilm(channel, from, message.film));
      case "state":
        return !state || message.state.rev > state.rev ? setState(message.state) : undefined;
    }
  };

  onStatus({ sharing });
  if (room.isIn) {
    onStatus({ chat: messages });
  }
  const signalingKey = await deriveSignalingKey(secrets.roomSecret, roomId);
  const sealer = new Sealer(roomId, signalingKey, keys, secrets.hostKeyHash, undefined, (key, chain) =>
    mayHost(room, key, chain),
  );
  const signaling = new Signaling(roomId, { t: "guest" }, sealer, {
    // The server gave us a new ID, or the host is back: either way the host needs to hear from us again
    onReady: (isHostOnline) => {
      if (claimAt === undefined) {
        const order = room.approved.findIndex(({ key }) => key === ownKey);
        waitForHost(isHostOnline ? TAKEOVER_AFTER : 0, order);
        if (room.isIn && !isHostOnline) {
          setHostGone(true);
        }
      }
      if (entry.asksAgain) {
        ask();
      }
    },
    onHostOnline: () => (entry.state.at === "waiting" || (isHostGone && entry.asksAgain)) && ask(),
    onClaimed: (heirs) => {
      if (!isClosed && room.chain.length > 0) {
        const next = snapshot();
        // Ours may be from before someone was removed. The server's list isn't, and has no names or keys in it.
        next.approved = next.approved.filter(({ key, heir }) => key === ownKey || (heir && heirs.includes(heir)));
        close();
        enter({ ...next, isHost: true });
      }
    },
    onSealed: (_from, { body, key }) => {
      const message = parseJson(body, isFromHost);
      switch (message?.kind) {
        case "decision":
          if (entry.decide(message)) {
            onStatus({ entry: entry.state });
            if (message.result === "approved") {
              save({ isIn: true });
            } else if (message.result === "denied") {
              forgetRoom();
            }
            if (message.result !== "approved") {
              setHostGone(false);
            }
          }
          return;
        case "connect":
          return entry.state.at === "approved" ? connect(key, message.conn, message.iceServers) : undefined;
        case "signal":
          return message.conn === connection?.number ? connection.peer.handleSignal(message.signal) : undefined;
        case "closed":
          entry.close(message.reason);
          leave();
          if (message.reason === "ended") {
            deleteSaved();
          } else if (message.reason === "removed") {
            forgetRoom();
          }
          return;
      }
    },
    onStopped: () => {
      onStatus({ entry: { at: "not-found" }, chat: undefined, isHostGone: false });
      deleteSaved();
    },
  });
  save(); // So that being turned away isn't forgotten by loading the page again

  const close = () => {
    isClosed = true;
    timers.forEach(clearInterval);
    clearTimeout(askSoon);
    signaling.close();
    links?.close();
    hangUp(connection);
    showing?.player.stop();
  };

  return {
    isHost: false,
    askAgain: ask,
    act: (action) => send({ t: "action", action }),
    keepPlaying: () => send({ t: "keep-playing" }),
    chooseAudio: (choice) => {
      audioChoice = choice;
      onStatus({ audioChoice });
      playWantedAudio();
    },
    chooseSubtitles: (choice) => {
      subtitleChoice = choice;
      onStatus({ subtitleChoice });
    },
    tune: (change) => {
      ownTuning = { ...ownTuning, ...change };
      onStatus({ ownTuning });
      playWantedDelay();
    },
    share: (change) => {
      sharing = { ...sharing, ...change };
      onStatus({ sharing });
      send({ t: "sharing", ...sharing });
    },
    lines: () => lines,
    say: (text) => send({ t: "chat", text }),
    resume: followNow,
    close,
  };
}

/**
 * Whether this may be the host, as far as this person knows. Someone who was removed may still have permission from
 * before that, also to make others the host. Whoever was let in or the host at that time is fine.
 */
export function mayHost(room: Pick<SavedRoom, "approved" | "removed" | "hostKey">, key: string, chain: Mandate[]) {
  const { approved, removed = [], hostKey } = room;
  const isKnown = key === hostKey || approved.some((other) => other.key === key);
  return !removed.includes(key) && (isKnown || !chain.some(({ pub }) => removed.includes(pub)));
}

function whenOpen(channel: RTCDataChannel, action: (channel: RTCDataChannel) => void): void {
  if (channel.readyState === "open") {
    action(channel);
  } else {
    channel.addEventListener("open", () => action(channel), { once: true });
  }
}
