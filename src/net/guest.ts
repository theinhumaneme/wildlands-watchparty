import { CustomSource } from "mediabunny";
import { isToGuest, type Film, type RoomState, type ToHost } from "../../shared/control";
import { isFromHost, type FromGuest } from "../../shared/entry";
import { HOST_ID } from "../../shared/signaling";
import { parseJson } from "../../shared/validate";
import { deriveSignalingKey, type LinkSecrets } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { guestKeysFor } from "../crypto/store";
import { FilmPlayer } from "../media/player";
import { HostClock } from "../room/clock";
import { Entry } from "../room/entry";
import { follow, FOLLOW_INTERVAL } from "../room/follow";
import { FilmReader } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { errorText, type GuestSession, type OnStatus } from "./status";

const PINGS_ON_JOIN = 5;
const PING_INTERVAL = 10_000;
const REPEAT_REQUEST_INTERVAL = 15_000;

/** Asks to join a room, and once let in plays the film the host sends. */
export async function joinRoom(
  roomId: string,
  { roomSecret, hostKeyHash }: LinkSecrets,
  name: string,
  video: HTMLVideoElement,
  onStatus: OnStatus,
): Promise<GuestSession> {
  const entry = new Entry(name, () => Date.now());
  const clock = new HostClock();
  let connection: { number: number; peer: Peer; control?: RTCDataChannel } | undefined;
  let film: Film | undefined;
  let state: RoomState | undefined;
  let reader: FilmReader | undefined;
  let player: FilmPlayer | undefined;

  const fail = (error: unknown) => onStatus({ message: errorText(error), error: true });
  const sendToHost = (message: FromGuest) => signaling.sendTo(HOST_ID, message);
  const send = (message: ToHost) => {
    if (connection?.control?.readyState === "open") {
      connection.control.send(JSON.stringify(message));
    }
  };
  const ping = () => send({ t: "ping", sentAt: performance.now() });
  const followNow = () => {
    if (state && player?.duration) {
      follow(video, state, clock.hostNow(performance.now()), player.duration);
    }
  };
  const timers = [
    setInterval(followNow, FOLLOW_INTERVAL),
    setInterval(ping, PING_INTERVAL),
    setInterval(() => entry.unanswered && sendToHost(entry.unanswered), REPEAT_REQUEST_INTERVAL),
  ];

  const ask = () => {
    const request = entry.ask();
    if (request) {
      onStatus({ entry: entry.state, message: undefined, error: false });
      sendToHost(request);
    }
  };

  const leave = () => {
    connection?.peer.close();
    connection = undefined;
    player?.stop();
    film = state = reader = player = undefined;
    onStatus({
      entry: entry.state,
      film: undefined,
      duration: undefined,
      members: undefined,
      message: undefined,
      error: false,
    });
  };

  const startFilm = async (channel: RTCDataChannel, next: Film) => {
    if (reader && film?.filmId === next.filmId) {
      reader.attach(channel); // Reconnected: carry on with what's already loaded
      return;
    }
    film = next;
    const source = (reader = new FilmReader(next.filmId, next.size));
    source.attach(channel);
    player = new FilmPlayer({
      source: new CustomSource({
        getSize: () => source.size,
        read: (start, end) => source.read(start, end),
        prefetchProfile: "network",
        handleUnhandledError: (error) => {
          // A canceled read has already been dealt with by whoever canceled it
          if (!(error instanceof DOMException && error.name === "AbortError")) {
            fail(error);
          }
        },
      }),
      video,
      cancelReads: () => source.cancelAll(),
      onError: fail,
    });
    await player.start();
    onStatus({ film, duration: player.duration, convertedAudio: player.convertedAudio });
    followNow();
  };

  const connect = (number: number, iceServers: RTCIceServer[]) => {
    if (connection && number <= connection.number) {
      return;
    }
    connection?.peer.close();
    const peer = new Peer(
      iceServers,
      (signal) => sendToHost({ kind: "signal", conn: number, signal }),
      () => fail("Couldn't connect to the host. Trying again. This network may need a relay."),
    );
    const current = (connection = { number, peer } as NonNullable<typeof connection>);
    const channels = { control: openChannel(), film: openChannel() };
    peer.pc.ondatachannel = ({ channel }) => {
      if (channel.label === "control") {
        current.control = channel;
        channel.onmessage = ({ data }) => receive(data, channels.film.opened);
        whenOpen(channel, channels.control.resolve);
      } else if (channel.label === "film") {
        whenOpen(channel, channels.film.resolve);
      }
    };
    void channels.control.opened.then(() => {
      onStatus({ message: undefined, error: false });
      for (let i = 0; i < PINGS_ON_JOIN; i++) {
        ping();
      }
    });
  };

  const receive = (data: unknown, filmChannel: Promise<RTCDataChannel>) => {
    const message = parseJson(data, isToGuest);
    if (message?.t === "pong") {
      clock.addPing(message.sentAt, message.hostTime, performance.now());
    } else if (message?.t === "members") {
      onStatus({ members: message.members, you: message.you });
    } else if (message?.t === "film") {
      filmChannel.then((channel) => startFilm(channel, message.film)).catch(fail);
    } else if (message && (!state || message.state.rev > state.rev)) {
      state = message.state;
      onStatus({ running: state.running });
      followNow();
    }
  };

  const keys = await guestKeysFor(roomId);
  const sealer = new Sealer(roomId, await deriveSignalingKey(roomSecret, roomId), keys, hostKeyHash);
  const signaling = new Signaling(roomId, { t: "guest" }, sealer, {
    // The server gave us a new ID, or the host is back: either way the host needs to hear from us again
    onReady: () => entry.asksAgain && ask(),
    onHostOnline: () => entry.state.at === "waiting" && ask(),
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
    resume: followNow,
    close: () => {
      timers.forEach(clearInterval);
      signaling.close();
      connection?.peer.close();
      player?.stop();
    },
  };
}

function openChannel() {
  const { promise, resolve } = Promise.withResolvers<RTCDataChannel>();
  return { opened: promise, resolve };
}

function whenOpen(channel: RTCDataChannel, action: (channel: RTCDataChannel) => void): void {
  if (channel.readyState === "open") {
    action(channel);
  } else {
    channel.addEventListener("open", () => action(channel), { once: true });
  }
}
