import { CustomSource } from "mediabunny";
import { STATS_INTERVAL } from "../../shared/constants";
import {
  isToGuest,
  type Film,
  type ChatMessage,
  type MemberStatus,
  type RoomState,
  type ToHost,
} from "../../shared/control";
import { isFromHost, type FromGuest } from "../../shared/entry";
import { HOST_ID } from "../../shared/signaling";
import { chosen, type Choice, type Tracks, tuned, type OwnTuning } from "../../shared/tracks";
import { parseJson } from "../../shared/validate";
import { deriveSignalingKey, type LinkSecrets } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { guestKeysFor } from "../crypto/store";
import { testVideo } from "../media/codec";
import { FilmPlayer } from "../media/player";
import { withMessages } from "../room/chat";
import { HostClock, positionAt } from "../room/clock";
import { Entry } from "../room/entry";
import { Follower, FOLLOW_INTERVAL } from "../room/follow";
import { SubtitleLines } from "../room/lines";
import { FilmReader } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { readLink, Speed, videoStats } from "./stats";
import { errorText, type GuestSession, type OnStatus } from "./status";

const PINGS_ON_JOIN = 5;
const PING_INTERVAL = 10_000;
const REPEAT_REQUEST_INTERVAL = 15_000;
/** How long to let the host replace a lost connection by itself before asking to come back, in milliseconds. */
const ASK_AFTER_LOSS = 3000;

interface Connection {
  number: number;
  peer: Peer;
  control?: RTCDataChannel;
  /** The host's clock starts over when its page is refreshed, so every connection measures it anew. */
  clock: HostClock;
  filmChannel: PromiseWithResolvers<RTCDataChannel>;
}

/** What to play right now, and how. Stays in place while a lost connection is being replaced. */
interface Showing {
  film: Film;
  reader: FilmReader;
  player: FilmPlayer;
  isStarted: boolean;
  /** How it's going until it has started. */
  status: MemberStatus;
}

/** Asks to join a room, and once let in plays the film the host sends. */
export async function joinRoom(
  roomId: string,
  { roomSecret, hostKeyHash }: LinkSecrets,
  name: string,
  video: HTMLVideoElement,
  onStatus: OnStatus,
): Promise<GuestSession> {
  const entry = new Entry(name, () => Date.now());
  let connection: Connection | undefined;
  let state: RoomState | undefined;
  let showing: Showing | undefined;
  let isHostGone = false;
  let tracks: Tracks | undefined;
  let audioChoice: Choice = "host";
  let subtitleChoice: Choice = "host";
  let ownTuning: OwnTuning = {};
  let lines = new SubtitleLines();
  let messages: readonly ChatMessage[] = [];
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
    if (current && showing?.isStarted) {
      const { isRelayed, roundTrip } = await readLink(current.peer.pc);
      send({ t: "stats", stats: { ...videoStats(video, follower), speed: speed.perSecond, isRelayed, roundTrip } });
    }
  };

  const timers = [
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
    ended.peer.close();
    connection = undefined;
    setHostGone(true);
    clearTimeout(askSoon);
    askSoon = setTimeout(() => isHostGone && !connection && entry.asksAgain && ask(), ASK_AFTER_LOSS);
  };

  const leave = () => {
    clearTimeout(askSoon);
    connection?.peer.close();
    showing?.player.stop();
    connection = state = showing = undefined;
    isHostGone = false;
    messages = [];
    forgetTracks();
    onStatus({
      chat: messages,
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

  const setState = (next: RoomState) => {
    if (state && state.filmId !== next.filmId) {
      forgetTracks();
    }
    state = next;
    onStatus({ wantPlaying: state.wantPlaying, waitingFor: state.waitingFor });
    followNow();
  };

  const showFilm = async (channel: RTCDataChannel, { clock }: Connection, film: Film) => {
    if (showing?.film.filmId === film.filmId) {
      showing.reader.attach(channel); // Reconnected: carry on with what's already loaded
      reportStatus();
      return;
    }
    showing?.player.stop();
    follower.reset();
    speed = new Speed();
    const reader = new FilmReader(film.filmId, film.size);
    reader.attach(channel);
    const player = new FilmPlayer({
      source: new CustomSource({
        getSize: () => reader.size,
        read: (start, end) => reader.read(start, end),
        prefetchProfile: "network",
        handleUnhandledError: (error) => {
          // A canceled read has already been dealt with by whoever canceled it
          if (!(error instanceof DOMException && error.name === "AbortError")) {
            fail(error);
          }
        },
      }),
      video,
      cancelReads: () => reader.cancelAll(),
      onError: fail,
    });
    const next = (showing = { film, reader, player, isStarted: false, status: "checking" } as Showing);
    reportStatus();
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
    }
    if (showing === next) {
      next.isStarted = true;
      reportStatus();
      onStatus({ film, duration: player.duration });
      playWantedAudio(); // In case it changed in the meantime
      followNow();
    }
  };

  const connect = (number: number, iceServers: RTCIceServer[]) => {
    if (connection && number <= connection.number) {
      return;
    }
    connection?.peer.close();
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
      peer,
      clock: new HostClock(),
      filmChannel: Promise.withResolvers<RTCDataChannel>(),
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
        return followNow();
      case "welcome":
        onStatus({ you: message.you, members: message.members, message: undefined, error: false });
        setHostGone(false);
        setState(message.state);
        return void from.filmChannel.promise.then((channel) => showFilm(channel, from, message.film));
      case "members":
        return onStatus({ members: message.members });
      case "chat":
        messages = withMessages(messages, message.messages);
        return onStatus({ chat: messages });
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

  const keys = await guestKeysFor(roomId);
  const sealer = new Sealer(roomId, await deriveSignalingKey(roomSecret, roomId), keys, hostKeyHash);
  const signaling = new Signaling(roomId, { t: "guest" }, sealer, {
    // The server gave us a new ID, or the host is back: either way the host needs to hear from us again
    onReady: () => entry.asksAgain && ask(),
    onHostOnline: () => (entry.state.at === "waiting" || (isHostGone && entry.asksAgain)) && ask(),
    onSealed: (_from, { body }) => {
      const message = parseJson(body, isFromHost);
      switch (message?.kind) {
        case "decision":
          if (entry.decide(message)) {
            onStatus({ entry: entry.state });
          }
          return;
        case "connect":
          return entry.state.at === "approved" ? connect(message.conn, message.iceServers) : undefined;
        case "signal":
          return message.conn === connection?.number ? connection.peer.handleSignal(message.signal) : undefined;
        case "closed":
          entry.close(message.reason);
          return leave();
      }
    },
    onStopped: () => onStatus({ entry: { at: "not-found" } }),
  });

  return {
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
    lines: () => lines,
    say: (text) => send({ t: "chat", text }),
    resume: followNow,
    close: () => {
      timers.forEach(clearInterval);
      clearTimeout(askSoon);
      signaling.close();
      connection?.peer.close();
      showing?.player.stop();
    },
  };
}

function whenOpen(channel: RTCDataChannel, action: (channel: RTCDataChannel) => void): void {
  if (channel.readyState === "open") {
    action(channel);
  } else {
    channel.addEventListener("open", () => action(channel), { once: true });
  }
}
