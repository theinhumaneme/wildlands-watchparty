import { BlobSource, CustomSource } from "mediabunny";
import { HOST_ID } from "../../shared/signaling";
import type { Action, Film, RoomState, ToGuest, ToHost } from "../../shared/control";
import { FilmPlayer } from "../media/player";
import { applyAction, HostClock } from "../room/clock";
import { follow } from "../room/follow";
import { randomId } from "../room/random";
import { FilmReader, serveFilm } from "./film";
import { Peer, type PeerSignal } from "./peer";
import { Signaling } from "./signaling";

const PINGS_ON_JOIN = 5;
const PING_INTERVAL = 10_000;
/** How often to check that the video is still at the room's position, in milliseconds. */
const FOLLOW_INTERVAL = 1000;

export interface SessionStatus {
  message: string;
  error?: boolean;
  film?: Film;
  duration?: number;
  running?: boolean;
  convertedAudio?: string | null;
}

type OnStatus = (status: Partial<SessionStatus>) => void;

export interface Session {
  act: (action: Action) => void;
  /** Start playback from a click, which browsers require before they allow sound. */
  resume: () => void;
  close: () => void;
}

/** Runs the room: plays the file here, and serves it to whoever connects. */
export async function hostRoom(
  roomId: string,
  file: File,
  video: HTMLVideoElement,
  onStatus: OnStatus,
): Promise<Session> {
  const film: Film = { filmId: randomId(8), name: file.name, size: file.size };
  const guests = new Map<string, { peer: Peer; control: RTCDataChannel }>();
  let state: RoomState = { rev: 0, filmId: film.filmId, running: false, position: 0, hostTime: performance.now() };

  const player = new FilmPlayer({
    source: new BlobSource(file),
    video,
    onError: (error) => onStatus({ message: error.message, error: true }),
  });
  await player.start();
  onStatus({ film, duration: player.duration, running: false, convertedAudio: player.convertedAudio });

  const followNow = () => follow(video, state, performance.now(), player.duration);
  const timer = setInterval(followNow, FOLLOW_INTERVAL);

  const act = (action: Action) => {
    state = applyAction(state, action, performance.now(), player.duration);
    onStatus({ running: state.running });
    followNow();
    for (const { control } of guests.values()) {
      send(control, { t: "state", state });
    }
  };

  const connect = (peerId: string, iceServers: RTCIceServer[]) => {
    guests.get(peerId)?.peer.close();
    const peer = new Peer(
      iceServers,
      (signal) => signaling.send({ t: "relay", to: peerId, msg: signal }),
      () => onStatus({ message: "Could not connect to a guest.", error: true }),
    );
    const control = peer.pc.createDataChannel("control");
    const filmChannel = peer.pc.createDataChannel("film");
    serveFilm(filmChannel, film.filmId, file);
    control.onopen = () => {
      onStatus({ message: "A guest is connected." });
      send(control, { t: "film", film });
      send(control, { t: "state", state });
    };
    control.onmessage = ({ data }) => {
      const message = JSON.parse(data as string) as ToHost;
      if (message.t === "ping") {
        send(control, { t: "pong", sentAt: message.sentAt, hostTime: performance.now() });
      } else {
        act(message.action);
      }
    };
    guests.set(peerId, { peer, control });
    peer.offer();
  };

  const waiting: string[] = [];
  const signaling = new Signaling(
    roomId,
    { t: "host", token: randomId(32) },
    (message) => {
      if (message.t === "ready") {
        onStatus({ message: "Room is open. Share the link." });
      } else if (message.t === "relay") {
        if (message.msg === "join") {
          waiting.push(message.from);
          signaling.send({ t: "ice" });
        } else {
          guests.get(message.from)?.peer.handleSignal(message.msg as PeerSignal);
        }
      } else if (message.t === "ice") {
        for (const peerId of waiting.splice(0)) {
          signaling.send({ t: "relay", to: peerId, msg: { iceServers: message.iceServers } });
          connect(peerId, message.iceServers);
        }
      } else if (message.t === "peer-gone") {
        guests.get(message.peerId)?.peer.close();
        guests.delete(message.peerId);
        onStatus({ message: "A guest left." });
      } else if (message.t === "error") {
        onStatus({ message: `The room server refused: ${message.code}.`, error: true });
      }
    },
    () => onStatus({ message: "Lost the room server. New guests can't join.", error: true }),
  );

  return {
    act,
    resume: followNow,
    close: () => {
      clearInterval(timer);
      signaling.close();
      guests.forEach(({ peer }) => peer.close());
      player.stop();
    },
  };
}

/** Joins a room and plays the film the host sends. */
export function joinRoom(roomId: string, video: HTMLVideoElement, onStatus: OnStatus): Session {
  const clock = new HostClock();
  let peer: Peer | undefined;
  let control: RTCDataChannel | undefined;
  let filmChannel: RTCDataChannel | undefined;
  let film: Film | undefined;
  let state: RoomState | undefined;
  let player: FilmPlayer | undefined;

  const fail = (error: unknown) =>
    onStatus({ message: error instanceof Error ? error.message : String(error), error: true });

  const followNow = () => {
    if (state && player?.duration) {
      follow(video, state, clock.hostNow(performance.now()), player.duration);
    }
  };
  const ping = () => control && send(control, { t: "ping", sentAt: performance.now() });
  const timers = [setInterval(followNow, FOLLOW_INTERVAL), setInterval(ping, PING_INTERVAL)];

  const startFilm = async () => {
    if (!film || filmChannel?.readyState !== "open" || player) {
      return;
    }
    const reader = new FilmReader(filmChannel, film.filmId, film.size);
    player = new FilmPlayer({
      source: new CustomSource({
        getSize: () => reader.size,
        read: (start, end) => reader.read(start, end),
        prefetchProfile: "network",
        // A canceled read has already been dealt with by whoever canceled it
        handleUnhandledError: (error) => {
          if (!(error instanceof DOMException && error.name === "AbortError")) {
            fail(error);
          }
        },
      }),
      video,
      cancelReads: () => reader.cancelAll(),
      onError: fail,
    });
    await player.start();
    onStatus({ message: "Playing from the host.", film, duration: player.duration, convertedAudio: player.convertedAudio });
    followNow();
  };

  const onControl = ({ data }: MessageEvent) => {
    const message = JSON.parse(data as string) as ToGuest;
    if (message.t === "pong") {
      clock.addPing(message.sentAt, message.hostTime, performance.now());
    } else if (message.t === "film") {
      film = message.film;
      startFilm().catch(fail);
    } else if (!state || message.state.rev > state.rev) {
      state = message.state;
      onStatus({ running: state.running });
      followNow();
    }
  };

  const signaling = new Signaling(
    roomId,
    { t: "guest" },
    (message) => {
      if (message.t === "ready") {
        onStatus({ message: message.hostOnline ? "Connecting to the host." : "Waiting for the host." });
        signaling.send({ t: "relay", to: HOST_ID, msg: "join" });
      } else if (message.t === "host-online") {
        signaling.send({ t: "relay", to: HOST_ID, msg: "join" });
      } else if (message.t === "host-offline") {
        onStatus({ message: "The host disconnected." });
      } else if (message.t === "error") {
        onStatus({ message: message.code === "not-found" ? "This room doesn't exist." : `Refused: ${message.code}.`, error: true });
      } else if (message.t === "relay") {
        const signal = message.msg as PeerSignal & { iceServers?: RTCIceServer[] };
        if (!signal.iceServers) {
          peer?.handleSignal(signal);
          return;
        }
        peer?.close();
        peer = new Peer(
          signal.iceServers,
          (reply) => signaling.send({ t: "relay", to: HOST_ID, msg: reply }),
          () => fail("Could not connect directly to the host. A relay is needed on this network."),
        );
        peer.pc.ondatachannel = ({ channel }) => {
          if (channel.label === "control") {
            control = channel;
            channel.onmessage = onControl;
            whenOpen(channel, () => {
              for (let i = 0; i < PINGS_ON_JOIN; i++) {
                ping();
              }
            });
          } else {
            filmChannel = channel;
            whenOpen(channel, () => void startFilm().catch(fail));
          }
        };
      }
    },
    () => onStatus({ message: "Lost the room server." }),
  );

  return {
    act: (action) => control && send(control, { t: "action", action }),
    resume: followNow,
    close: () => {
      timers.forEach(clearInterval);
      signaling.close();
      peer?.close();
      player?.stop();
    },
  };
}

function whenOpen(channel: RTCDataChannel, action: () => void): void {
  if (channel.readyState === "open") {
    action();
  } else {
    channel.addEventListener("open", action, { once: true });
  }
}

function send(channel: RTCDataChannel, message: ToHost | ToGuest): void {
  if (channel.readyState === "open") {
    channel.send(JSON.stringify(message));
  }
}
