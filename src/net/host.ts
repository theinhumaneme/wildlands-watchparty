import { BlobSource } from "mediabunny";
import { randomBytes, randomId } from "../../shared/bytes";
import { FILM_LOW_WATER, SAVE_INTERVAL, STATS_INTERVAL } from "../../shared/constants";
import { isToHost, type Film, type Notice, type Person, type Stats, type ToGuest } from "../../shared/control";
import { isFromGuest, type FromHost } from "../../shared/entry";
import { HOST_ID } from "../../shared/signaling";
import {
  inBatches,
  NO_DELAYS,
  tuned,
  USUAL_TUNING,
  type SubtitleLine,
  type Tracks,
  type Tuning,
} from "../../shared/tracks";
import { parseJson } from "../../shared/validate";
import { createSigningKeys, deriveSignalingKey, formatFragment, hashPublicKey } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { deleteRoom, saveRoom, type SavedRoom } from "../crypto/store";
import { describeSubtitles } from "../media/check";
import { testVideo } from "../media/codec";
import { FilmPlayer } from "../media/player";
import { scanSubtitles } from "../media/scan";
import { parseSubtitleFile } from "../media/subtitles";
import { Authority } from "../room/authority";
import { Chat } from "../room/chat";
import { Follower, FOLLOW_INTERVAL } from "../room/follow";
import { SubtitleLines } from "../room/lines";
import { Lobby, type Member } from "../room/lobby";
import { drained, serveFilm } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { readLink, Speed, videoStats } from "./stats";
import { errorText, type HostSession, type OnStatus, type Status } from "./status";

interface Connection {
  number: number;
  peer: Peer;
  control: RTCDataChannel;
  /** Whether it ever worked. */
  isOpen: boolean;
  bytesSent: number;
  /** What the guest last told us. */
  stats?: Stats;
}

/** Subtitle files the host adds are numbered from here, after any that a film could have inside. */
const FIRST_ADDED_TRACK = 1_000_000;

/**
 * Runs the room: plays the file here, decides who gets in and where everyone is in the film, and serves the film.
 * With `saved`, it's the same room as before a refresh, paused where it was if the file is the same one.
 */
export async function hostRoom(
  name: string,
  file: File,
  saved: SavedRoom | undefined,
  video: HTMLVideoElement,
  onStatus: OnStatus,
): Promise<HostSession> {
  const isSameFilm = saved?.film.name === file.name && saved.film.size === file.size;
  const filmOf = ({ name, size }: File): Film => ({ filmId: randomId(8), name, size });
  let film = isSameFilm ? saved.film : filmOf(file);

  const playerFor = (file: File) =>
    new FilmPlayer({
      source: new BlobSource(file),
      video,
      onError: (error) => onStatus({ message: error.message, error: true }),
    });
  let player = playerFor(file);
  const settings = isSameFilm ? saved.settings : undefined;
  await player.check(settings?.hostAudio);
  await testVideo(player.videoKind);

  const roomId = saved?.roomId ?? randomId(16);
  const roomSecret = saved?.roomSecret ?? randomBytes(32);
  const keys = saved?.keys ?? (await createSigningKeys());
  const token = saved?.token ?? randomId(32);
  const hostKeyHash = await hashPublicKey(keys.publicKey);
  const sealer = new Sealer(roomId, await deriveSignalingKey(roomSecret, roomId), keys);

  const connections = new Map<string, Connection>();
  let lastNumber = 0;
  let isOver = false;

  const sendTo = (peerId: string, message: FromHost) => signaling.sendTo(peerId, message);
  const sendToAll = (message: ToGuest) => {
    for (const { control } of connections.values()) {
      send(control, message);
    }
  };

  const save = () => {
    if (!isOver) {
      const { position } = room;
      const { approvedKeys } = lobby;
      const saved = { roomId, roomSecret, keys, token, name, film, position, approvedKeys, chat: chat.messages };
      const { hostAudio, hostSubtitles, hostTuning } = tracks;
      const addedTracks = tracks.subtitles.filter(({ id }) => id >= FIRST_ADDED_TRACK);
      const settings = { hostAudio, hostSubtitles, hostTuning, addedTracks, addedLines };
      saveRoom({ ...saved, settings, savedAt: Date.now() }).catch((error: unknown) =>
        console.warn("[host] this browser won't save the room", error),
      );
    }
  };

  const chat = new Chat(() => performance.now(), saved?.chat);
  const say = (senderId: string, senderName: string, text: string) => {
    const message = chat.add(senderId, senderName, text, Date.now());
    if (message) {
      onStatus({ chat: chat.messages });
      sendToAll({ t: "chat", messages: [message] });
      save();
    }
  };

  /** The tracks before anything is known about a film. Only how subtitles look carries over from the last one. */
  const newTracks = (hostTuning: Tuning): Tracks => ({
    audio: [],
    subtitles: [],
    hostAudio: null,
    hostSubtitles: null,
    hostTuning: { ...hostTuning, ...NO_DELAYS },
  });
  let tracks = newTracks(saved?.settings?.hostTuning ?? USUAL_TUNING);
  let addedLines: readonly SubtitleLine[] = [];
  if (settings) {
    const { hostAudio, hostSubtitles, hostTuning, addedTracks } = settings;
    tracks = { ...tracks, hostAudio, hostSubtitles, hostTuning, subtitles: addedTracks };
    addedLines = settings.addedLines;
    player.setAudioDelay(hostTuning.audioDelay);
  }
  let lines = new SubtitleLines();
  let scanned = 0;
  let stopScan = () => {};

  const setTracks = (change: Partial<Tracks>) => {
    tracks = { ...tracks, ...change };
    onStatus({ tracks, audioPlaying: player.audioTrack, convertedAudio: player.convertedAudio });
    sendToAll({ t: "tracks", film: film.filmId, tracks });
    save();
  };
  const addLines = (found: SubtitleLine[], progress: number) => {
    lines.add(found);
    scanned = progress;
    onStatus({ scanned });
    for (const batch of found.length > 0 ? inBatches(found) : [[]]) {
      sendToAll({ t: "cues", film: film.filmId, lines: batch, scanned });
    }
  };
  /** Lists the tracks of a new film, and starts looking for the subtitles inside it. */
  const readTracks = async () => {
    stopScan();
    lines = new SubtitleLines();
    lines.add(addedLines);
    scanned = 0;
    const { filmId } = film;
    const audio = await player.audioTracks();
    if (filmId !== film.filmId || isOver) {
      return;
    }
    setTracks({ audio, hostAudio: player.audioTrack });
    stopScan = scanSubtitles(
      file,
      room.position,
      (found) =>
        setTracks({
          // After them come any that were added in the meantime
          subtitles: [...describeSubtitles(found), ...tracks.subtitles],
        }),
      addLines,
    );
  };
  const addSubtitles = async (added: File) => {
    const found = parseSubtitleFile(added.name, await added.arrayBuffer());
    if (found.length === 0) {
      onStatus({ message: `No subtitles found in ${added.name}.`, error: true });
      return;
    }
    const id = Math.max(FIRST_ADDED_TRACK, ...tracks.subtitles.map(({ id }) => id + 1));
    const own = found.map((line) => ({ ...line, track: id }));
    addedLines = [...addedLines, ...own];
    addLines(own, scanned);
    setTracks({
      subtitles: [...tracks.subtitles, { id, label: added.name.slice(0, 300), isSupported: true }],
      hostSubtitles: id,
    });
    onStatus({ message: undefined, error: false });
  };

  const upload = new Speed();
  let uploaded = 0;
  const shareStats = async () => {
    await Promise.all(
      [...connections.values()].map(async (connection) => {
        const { bytesSent } = await readLink(connection.peer.pc);
        uploaded += Math.max(0, bytesSent - connection.bytesSent);
        connection.bytesSent = bytesSent;
      }),
    );
    upload.add(performance.now(), uploaded);
    const guests = [...connections].flatMap(([id, { stats }]) => (stats ? [{ ...stats, id }] : []));
    const stats = { people: [{ ...videoStats(video, follower), id: HOST_ID }, ...guests], upload: upload.perSecond };
    onStatus({ stats });
    sendToAll({ t: "stats", ...stats });
  };

  const room = new Authority(
    film.filmId,
    player.duration,
    isSameFilm ? saved.position : 0,
    () => performance.now(),
    () => {
      const { state } = room;
      showState();
      // Changing films sends the new state along with the film
      if (state.filmId === film.filmId) {
        sendToAll({ t: "state", state });
        followNow();
      }
      save();
    },
  );
  const showState = () => onStatus({ wantPlaying: room.state.wantPlaying, waitingFor: room.state.waitingFor });

  /** Notes how someone's film is loading, and shows everyone. */
  const report = (id: string, status: Person["status"]) => {
    room.report(id, status);
    showMembers();
  };
  const follower = new Follower(video, (status) => report(HOST_ID, status));
  const followNow = () => {
    const now = performance.now();
    follower.tick(room.state, now, now, player.duration, document.hidden);
  };

  const everyone = (): Person[] => [
    { id: HOST_ID, name, status: room.statusOf(HOST_ID) },
    ...lobby.members.map(({ id, name }) => ({ id, name, status: room.statusOf(id) })),
  ];
  const showMembers = () => {
    const members = everyone();
    onStatus({ members });
    sendToAll({ t: "members", members });
  };
  const tell = (notice: Notice) => {
    onStatus({ notice });
    sendToAll({ t: "notice", notice });
  };

  const act = (name: string, action: Parameters<HostSession["act"]>[0]) => {
    room.act(action);
    tell({ name, did: action.kind, ...(action.kind === "seek" && { position: room.state.position }) });
  };
  const keepPlaying = (name: string) => {
    if (room.state.waitingFor.length > 0) {
      room.keepPlaying();
      tell({ name, did: "keep-playing" });
    }
  };

  const disconnect = (memberId: string) => {
    const connection = connections.get(memberId);
    connections.delete(memberId);
    connection?.peer.close();
    room.leave(memberId);
  };

  /** Only ever called for members, so nobody learns the host's address before being let in. */
  const connect = async (member: Member) => {
    disconnect(member.id);
    // Based on the time, so it still goes up after a refresh
    const number = (lastNumber = Math.max(lastNumber + 1, Date.now()));
    const { peerId } = member;
    const iceServers = await signaling.iceServers();
    const isCurrent = lobby.members.includes(member) && member.peerId === peerId;
    if (!peerId || !isCurrent || (connections.get(member.id)?.number ?? 0) > number) {
      return;
    }
    sendTo(peerId, { kind: "connect", conn: number, iceServers });
    const peer = new Peer(
      iceServers,
      (signal) => sendTo(peerId, { kind: "signal", conn: number, signal }),
      () => lost(member, number),
    );
    const control = peer.pc.createDataChannel("control");
    const connection: Connection = { number, peer, control, isOpen: false, bytesSent: 0 };
    connections.set(member.id, connection);
    serveFilm(peer.pc.createDataChannel("film"), () => ({ filmId: film.filmId, file }));
    control.onopen = () => {
      connection.isOpen = true;
      send(control, { t: "welcome", members: everyone(), you: member.id, film, state: room.state });
      send(control, { t: "tracks", film: film.filmId, tracks });
      inBatches(chat.messages).forEach((messages) => send(control, { t: "chat", messages }));
      void sendAllLines(control);
    };
    control.onclose = () => lost(member, number);
    control.onmessage = ({ data }) => {
      const message = parseJson(data, isToHost);
      if (connections.get(member.id) !== connection) {
        return;
      }
      switch (message?.t) {
        case "ping":
          return send(control, { t: "pong", sentAt: message.sentAt, hostTime: performance.now() });
        case "action":
          return act(member.name, message.action);
        case "keep-playing":
          return keepPlaying(member.name);
        case "chat":
          return say(member.id, member.name, message.text);
        case "stats":
          connection.stats = message.stats;
          return;
        case "status":
          return message.film === film.filmId ? report(member.id, message.status) : undefined;
      }
    };
    peer.offer();
  };

  /** Subtitles can be a few megabytes, so they're sent bit by bit to leave room for everything else. */
  const sendAllLines = async (control: RTCDataChannel) => {
    control.bufferedAmountLowThreshold = FILM_LOW_WATER;
    const { filmId } = film;
    for (const batch of inBatches(lines.all())) {
      await drained(control);
      if (film.filmId !== filmId) {
        return;
      }
      send(control, { t: "cues", film: filmId, lines: batch, scanned });
    }
  };

  /**
   * A connection ended. One that worked is replaced if the guest is still on the server. One that never did gives up
   * their place, and it's up to the guest to ask again.
   */
  const lost = (member: Member, number: number) => {
    const connection = connections.get(member.id);
    if (connection?.number !== number) {
      return;
    }
    disconnect(member.id);
    if (member.peerId && connection.isOpen) {
      void connect(member);
    } else {
      lobby.leave(member.id);
    }
  };

  const lobby = new Lobby(
    {
      answer: (peerId, nonce, result) => sendTo(peerId, { kind: "decision", nonce, result }),
      connect: (member) => void connect(member),
      disconnect: ({ id }) => disconnect(id),
      replaced: (peerId) => sendTo(peerId, { kind: "closed", reason: "replaced" }),
      removed: (peerId) => sendTo(peerId, { kind: "closed", reason: "removed" }),
      changed: () => {
        onStatus({ requests: [...lobby.requests] });
        showMembers();
        save();
      },
    },
    () => performance.now(),
    saved?.approvedKeys,
  );

  const close = () => {
    timers.forEach(clearInterval);
    stopScan();
    signaling.close();
    [...connections.keys()].forEach(disconnect);
    player.stop();
  };
  const finish = (over: NonNullable<Status["over"]>) => {
    isOver = true;
    close();
    onStatus({ over });
  };

  const changeFilm = async (nextFile: File) => {
    onStatus({ message: "Reading the file.", error: false });
    const next = playerFor(nextFile);
    try {
      await next.check(); // If it can't be played, the current film stays
      await testVideo(next.videoKind);
    } catch (error) {
      onStatus({ message: errorText(error), error: true });
      return;
    }
    player.stop();
    player = next;
    file = nextFile;
    follower.reset();
    const nextFilm = filmOf(file);
    room.changeFilm(nextFilm.filmId, player.duration);
    film = nextFilm;
    tracks = newTracks(tracks.hostTuning);
    addedLines = [];
    sendToAll({ t: "film", film, state: room.state });
    showFilm();
    showMembers();
    tell({ name, did: "film" });
    save();
    await player.start();
    await readTracks();
  };
  const showFilm = () =>
    onStatus({
      film,
      duration: player.duration,
      convertedAudio: player.convertedAudio,
      message: undefined,
      error: false,
    });

  await player.start(room.position);
  const timers = [
    setInterval(followNow, FOLLOW_INTERVAL),
    setInterval(save, SAVE_INTERVAL),
    setInterval(shareStats, STATS_INTERVAL),
  ];
  const signaling = new Signaling(roomId, { t: "host", token }, sealer, {
    onReady: () => undefined,
    onSealed: (from, { body, key }) => {
      const message = parseJson(body, isFromGuest);
      if (message?.kind === "join") {
        lobby.ask(from, key, message);
      } else if (message) {
        const member = lobby.members.find(({ peerId }) => peerId === from);
        const connection = member && connections.get(member.id);
        if (connection?.number === message.conn) {
          connection.peer.handleSignal(message.signal);
        }
      }
    },
    onPeerGone: (peerId) => {
      const member = lobby.peerGone(peerId);
      // Losing only the server doesn't stop the film, so members with a working connection stay
      if (member && connections.get(member.id)?.peer.pc.connectionState !== "connected") {
        lobby.leave(member.id);
      }
    },
    onStopped: (reason) => finish(reason === "replaced" ? "replaced" : "refused"),
  });

  onStatus({ you: HOST_ID, requests: [], chat: chat.messages });
  showFilm();
  showState();
  showMembers();
  save();
  await readTracks();
  return {
    link: `${location.origin}/r/${roomId}#${formatFragment({ roomSecret, hostKeyHash })}`,
    act: (action) => act(name, action),
    keepPlaying: () => keepPlaying(name),
    resume: followNow,
    letIn: (key) => lobby.letIn(key),
    turnAway: (key) => lobby.turnAway(key),
    remove: (memberId) => lobby.remove(memberId),
    changeFilm,
    addSubtitles,
    chooseAudio: (choice) => {
      if (typeof choice === "number") {
        player.setAudio(choice).then(
          () => setTracks({ hostAudio: player.audioTrack }),
          (error: unknown) => onStatus({ message: errorText(error), error: true }),
        );
      }
    },
    chooseSubtitles: (choice) => choice !== "host" && setTracks({ hostSubtitles: choice }),
    tune: (change) => {
      setTracks({ hostTuning: tuned(change, tracks.hostTuning) });
      player.setAudioDelay(tracks.hostTuning.audioDelay);
    },
    lines: () => lines,
    say: (text) => say(HOST_ID, name, text),
    end: async () => {
      isOver = true;
      const peerIds = [...lobby.members, ...lobby.requests].flatMap(({ peerId }) => peerId ?? []);
      peerIds.forEach((peerId) => sendTo(peerId, { kind: "closed", reason: "ended" }));
      await Promise.all([signaling.flush(), deleteRoom(roomId).catch(() => undefined)]);
      finish("ended");
    },
    close,
  };
}

function send(channel: RTCDataChannel, message: ToGuest): void {
  if (channel.readyState === "open") {
    channel.send(JSON.stringify(message));
  }
}
