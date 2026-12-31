import { BlobSource } from "mediabunny";
import { randomId } from "../../shared/bytes";
import {
  BUFFER_AHEAD_SECONDS,
  CUES_IN_LINE,
  FILM_CHUNK,
  LANES_MAX,
  PIECE,
  PRINTS_BATCH,
  PRINTS_MAX_OPEN,
  SAVE_INTERVAL,
  STATS_INTERVAL,
  SUBTITLE_FILE_MAX,
} from "../../shared/constants";
import { isToHost, type Film, type Notice, type Person, type Stats, type ToGuest } from "../../shared/control";
import { isFromGuest, type FromHost } from "../../shared/entry";
import { HOST_ID, type Mandate } from "../../shared/signaling";
import { inBatches, NO_DELAYS, tuned, type SubtitleLine, type Tracks, type Tuning } from "../../shared/tracks";
import { parseJson } from "../../shared/validate";
import { deriveSignalingKey, extendChain } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { deleteRoom, saveRoom, whenMoved, type FilmSettings, type SavedRoom } from "../crypto/store";
import { describeFilm, describeSubtitles, findOpening } from "../media/check";
import { testVideo } from "../media/codec";
import { FilmPlayer } from "../media/player";
import { scanSubtitles } from "../media/scan";
import { parseSubtitleFile } from "../media/subtitles";
import { Authority } from "../room/authority";
import { Chat } from "../room/chat";
import { Follower, FOLLOW_INTERVAL } from "../room/follow";
import { SubtitleLines } from "../room/lines";
import { Lobby, type Member } from "../room/lobby";
import { Sharing } from "../room/sharing";
import { drained, servableFile, serveFilm } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { printOf } from "./pieces";
import { linkTo } from "./rooms";
import { readLink, Speed, videoStats } from "./stats";
import { errorText, type EnterRoom, type HostSession, type OnStatus, type Status } from "./status";

interface Connection {
  number: number;
  peer: Peer;
  control: RTCDataChannel;
  /** Extra connections that a guest far away has asked for, by their number. */
  lanes: Map<number, Peer>;
  /** The film whose subtitles they get. Opening it comes first. */
  linesOf?: string;
  /** Subtitles that are still to be sent. */
  cues: Extract<ToGuest, { t: "cues" }>[];
  isSendingLines: boolean;
  /** Whether it ever worked. */
  isOpen: boolean;
  bytesSent: number;
  /** What the guest last told us. */
  stats?: Stats;
  /** Their requests for fingerprints, answered one at a time because each reads and hashes a lot of film. */
  printing: Promise<void>;
  /** How many of those are waiting. */
  prints: number;
  /** What we last told the guest about getting the film from others, as JSON. */
  shared?: string;
}

/** Subtitle files the host adds are numbered from here, after any that a film could have inside. */
const FIRST_ADDED_TRACK = 1_000_000;

const NOTHING_SHARED = JSON.stringify({ t: "share", from: [], to: [] });

const TOO_LARGE =
  "This film is so large that most connections can't send it fast enough. You can try, but expect it to stop and load.";

/** The film everyone is watching. */
interface Showing {
  film: Film;
  file: File;
  player: FilmPlayer;
  /** Fingerprints of its pieces, by batch, as they're asked for. */
  prints: Map<number, Promise<string[]>>;
}

/**
 * Runs the room: decides who gets in and where everyone is in the film, and plays and serves the film once one is
 * picked. It ends when someone else becomes the host, and `enter` then goes on as a member.
 */
export async function hostRoom(
  saved: SavedRoom,
  video: HTMLVideoElement,
  onStatus: OnStatus,
  enter: EnterRoom,
): Promise<HostSession> {
  const { roomId, secrets, keys, token, name, chain } = saved;
  const ownKey = chain.at(-1)!.pub;
  const sealer = new Sealer(roomId, await deriveSignalingKey(secrets.roomSecret, roomId), keys, undefined, chain);
  let showing: Showing | undefined;
  /** What was playing before a refresh or under the last host, until a film is picked. */
  let lastFilm = saved.film;
  let picks = 0;

  const connections = new Map<string, Connection>();
  let lastNumber = 0;
  let isOver = false;

  const sendTo = (peerId: string, message: FromHost) => signaling.sendTo(peerId, message);
  const sendToAll = (message: ToGuest) => {
    for (const { control } of connections.values()) {
      send(control, message);
    }
  };

  /** Everything needed to come back, or to go on as a member. */
  const snapshot = (): SavedRoom => {
    const { hostAudio, hostSubtitles, hostTuning } = tracks;
    const addedTracks = tracks.subtitles.filter(({ id }) => id >= FIRST_ADDED_TRACK);
    const settings: FilmSettings = { hostAudio, hostSubtitles, hostTuning, addedTracks, addedLines };
    return {
      ...saved,
      hostKey: ownKey,
      approved: lobby.approved,
      removed: lobby.removed,
      chat: chat.messages,
      tuning: hostTuning,
      film: showing ? { film: showing.film, position: room.position, settings } : lastFilm,
    };
  };
  const save = () => {
    if (!isOver) {
      void saveRoom(snapshot());
    }
  };

  const chat = new Chat(() => performance.now(), saved.chat);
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
  let tracks = newTracks(saved.tuning);
  let addedLines: readonly SubtitleLine[] = [];
  let lines = new SubtitleLines();
  let scanned = 0;
  let stopScan = () => {};

  const setTracks = (change: Partial<Tracks>) => {
    if (showing) {
      const { film, player } = showing;
      tracks = { ...tracks, ...change };
      onStatus({ tracks, audioPlaying: player.audioTrack, convertedAudio: player.convertedAudio });
      sendToAll({ t: "tracks", film: film.filmId, tracks });
      save();
    }
  };
  const addLines = (found: SubtitleLine[], progress: number) => {
    if (!showing) {
      return;
    }
    const added = lines.add(found);
    scanned = progress;
    onStatus({ scanned });
    for (const connection of connections.values()) {
      if (connection.linesOf === showing.film.filmId) {
        void sendLines(connection, added);
      }
    }
  };
  /** Lists the tracks of a new film, and starts looking for the subtitles inside it. */
  const readTracks = async (current: Showing) => {
    stopScan();
    lines = new SubtitleLines();
    addLines([...addedLines], 0);
    const audio = await current.player.audioTracks();
    if (showing !== current || isOver) {
      return;
    }
    setTracks({ audio, hostAudio: current.player.audioTrack });
    stopScan = scanSubtitles(
      current.file,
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
    if (added.size > SUBTITLE_FILE_MAX) {
      onStatus({ message: `${added.name} is too large for a subtitle file.`, error: true });
      return;
    }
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
    if (!showing) {
      return;
    }
    await Promise.all(
      [...connections.values()].map(async (connection) => {
        const peers = [connection.peer, ...connection.lanes.values()];
        const bytesSent = (await Promise.all(peers.map(({ pc }) => readLink(pc)))).reduce(
          (sum, link) => sum + link.bytesSent,
          0,
        );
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
    "", // Until there's a film
    0,
    0,
    () => performance.now(),
    () => {
      const { state } = room;
      showState();
      // Changing films sends the new state along with the film
      if (state.filmId === showing?.film.filmId) {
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
    if (showing) {
      const now = performance.now();
      follower.tick(room.state, now, now, showing.player.duration, document.hidden);
    }
  };

  const everyone = (): Person[] =>
    [{ id: HOST_ID, name }, ...lobby.members].map(({ id, name }) => ({
      id,
      name,
      status: showing ? room.statusOf(id) : "ready",
    }));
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
    if (!showing) {
      return;
    }
    room.act(action);
    if (action.kind === "seek") {
      sharing.startOver();
    }
    tell({ name, did: action.kind, ...(action.kind === "seek" && { position: room.state.position }) });
  };
  const keepPlaying = (name: string) => {
    if (room.state.waitingFor.length > 0) {
      room.keepPlaying();
      tell({ name, did: "keep-playing" });
    }
  };

  const sharing = new Sharing(() => performance.now());
  /** Tells everyone whom to get the film from, and who may get it from them, if that has changed. */
  const arrange = () => {
    for (const [id, connection] of connections) {
      const to = [...sharing.plan].filter(([, sources]) => sources.includes(id)).map(([guest]) => guest);
      const message: ToGuest = { t: "share", from: [...(sharing.plan.get(id) ?? [])], to };
      const text = JSON.stringify(message);
      if (connection.isOpen && text !== (connection.shared ?? NOTHING_SHARED)) {
        connection.shared = text;
        send(connection.control, message);
      }
    }
  };
  const areLinked = (a: string, b: string) =>
    (sharing.plan.get(a)?.includes(b) || sharing.plan.get(b)?.includes(a)) ?? false;
  const sendPrints = async (control: RTCDataChannel, filmId: string, batch: number) => {
    const size = PRINTS_BATCH * PIECE;
    if (control.readyState !== "open" || showing?.film.filmId !== filmId || batch * size >= showing.film.size) {
      return;
    }
    const { film, file, prints } = showing;
    const found =
      prints.get(batch) ??
      file
        .slice(batch * size, (batch + 1) * size)
        .arrayBuffer()
        .then((data) =>
          Promise.all(
            Array.from({ length: Math.ceil(data.byteLength / PIECE) }, (_, i) =>
              printOf(new Uint8Array(data, i * PIECE, Math.min(PIECE, data.byteLength - i * PIECE))),
            ),
          ),
        );
    prints.set(batch, found);
    found.catch(() => prints.delete(batch)); // The next one to ask may have more luck
    send(control, { t: "prints", film: film.filmId, batch, prints: await found });
  };

  const disconnect = (memberId: string) => {
    const connection = connections.get(memberId);
    connections.delete(memberId);
    connection?.lanes.forEach((lane) => lane.close());
    connection?.peer.close();
    sharing.leave(memberId);
    arrange();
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
    const connection: Connection = {
      number,
      peer,
      control,
      lanes: new Map(),
      cues: [],
      isSendingLines: false,
      isOpen: false,
      bytesSent: 0,
      printing: Promise.resolve(),
      prints: 0,
    };
    connections.set(member.id, connection);
    const current = () => showing && { film: showing.film, source: servableFile(showing.file) };
    const all = { open: 0 };
    serveFilm(peer.pc.createDataChannel("film"), current, undefined, { all });
    const openLane = (number: number) => {
      const drop = () => {
        connection.lanes.delete(number);
        lane.close();
      };
      const lane: Peer = new Peer(iceServers, (signal) => send(control, { t: "lane", lane: number, signal }), drop);
      lane.pc.ondatachannel = ({ channel }) => {
        lane.pc.ondatachannel = null; // One is enough
        channel.addEventListener("close", drop);
        serveFilm(channel, current, undefined, { largest: FILM_CHUNK, all });
      };
      connection.lanes.set(number, lane);
      return lane;
    };
    control.onopen = () => {
      connection.isOpen = true;
      const film = showing?.film ?? null;
      send(control, { t: "welcome", members: everyone(), you: member.id, film, state: film && room.state });
      if (film) {
        send(control, { t: "tracks", film: film.filmId, tracks });
      }
      inBatches(chat.messages).forEach((messages) => send(control, { t: "chat", messages }));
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
          // Near the end there's little left to load, which says nothing about how well it's going
          if (showing && showing.player.duration - room.position > BUFFER_AHEAD_SECONDS) {
            sharing.report(member.id, message.stats.ahead, message.paces);
            arrange();
          }
          return;
        case "sharing":
          sharing.join(member.id, message.canHelp, message.wantsHost);
          return arrange();
        case "peer":
          return areLinked(member.id, message.to) && connections.has(message.to)
            ? send(connections.get(message.to)!.control, {
                t: "peer",
                from: member.id,
                link: message.link,
                signal: message.signal,
              })
            : undefined;
        case "lane": {
          const { lane, signal } = message;
          const isNew = signal.sdp?.type === "offer" && connection.lanes.size < LANES_MAX;
          return (connection.lanes.get(lane) ?? (isNew ? openLane(lane) : undefined))?.handleSignal(signal);
        }
        case "apart":
          if (sharing.plan.get(member.id)?.includes(message.id)) {
            if (message.isBad) {
              sharing.distrust(message.id);
            } else {
              sharing.keepApart(member.id, message.id);
            }
            arrange();
          }
          return;
        case "prints":
          if (connection.prints >= PRINTS_MAX_OPEN) {
            return;
          }
          connection.prints++;
          connection.printing = connection.printing
            .then(() => sendPrints(control, message.film, message.batch))
            .catch((error: unknown) => console.warn("[host] could not read the film", error))
            .finally(() => connection.prints--);
          return;
        case "heir":
          lobby.setHeir(member.key, message.hash);
          return shareHeirs();
        case "status":
          if (message.film !== showing?.film.filmId) {
            return;
          }
          if (message.status !== "checking" && message.status !== "stuck" && connection.linesOf !== message.film) {
            connection.linesOf = message.film;
            void sendLines(connection, lines.from(room.position));
          }
          return report(member.id, message.status);
      }
    };
    peer.offer();
  };

  /** Subtitles can be a few megabytes, so they're sent bit by bit to leave room for everything else. */
  const sendLines = async (connection: Connection, found: SubtitleLine[]) => {
    const { control, cues } = connection;
    const film = connection.linesOf!;
    const batches = found.length > 0 ? inBatches(found, CUES_IN_LINE) : [[]];
    cues.push(...batches.map((batch) => ({ t: "cues" as const, film, lines: batch, scanned })));
    if (connection.isSendingLines) {
      return;
    }
    connection.isSendingLines = true;
    control.bufferedAmountLowThreshold = CUES_IN_LINE;
    for (let next = cues.shift(); next; next = cues.shift()) {
      await drained(control, CUES_IN_LINE);
      if (next.film === showing?.film.filmId) {
        send(control, next);
      }
    }
    connection.isSendingLines = false;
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
        shareHeirs();
        save();
      },
    },
    () => performance.now(),
    saved.approved,
    saved.removed,
  );

  const chains = new Map<string, Promise<Mandate[] | null>>();
  let shared = "";
  /** Gives everyone here what they need to take over if this page closes, and tells the server who may. */
  const shareHeirs = () => {
    const { approved, removed, members } = lobby;
    const here = members.filter(({ id }) => connections.get(id)?.isOpen);
    const next = JSON.stringify([approved, removed, here.map(({ id }) => [id, connections.get(id)?.number])]);
    if (next === shared) {
      return;
    }
    shared = next;
    signaling.setHeirs(approved.flatMap(({ key, heir }) => (heir && key !== ownKey ? [heir] : [])));
    for (const { id, key } of here) {
      const chainFor = chains.get(key) ?? extendChain(chain, keys.privateKey, roomId, key);
      chains.set(key, chainFor);
      const { control } = connections.get(id)!;
      void chainFor.then((chain) => chain && send(control, { t: "deputy", chain, approved, removed }));
    }
  };
  const makeHost = async (memberId: string) => {
    const member = lobby.members.find(({ id }) => id === memberId);
    const heir = member && lobby.heirOf(member.key);
    if (member?.peerId && heir && (await chains.get(member.key))) {
      signaling.transfer(member.peerId, heir);
    } else if (member) {
      onStatus({ message: `${member.name} can't be the host right now. Try again in a moment.`, error: true });
    }
  };

  const close = () => {
    isOver = true;
    timers.forEach(clearInterval);
    stopScan();
    signaling.close();
    [...connections.keys()].forEach(disconnect);
    showing?.player.stop();
  };
  const finish = (over: NonNullable<Status["over"]>) => {
    close();
    onStatus({ over });
  };
  /** Someone else is the host. */
  const stepDown = () => {
    if (!isOver) {
      const room = snapshot();
      close();
      enter({ ...room, isHost: false });
    }
  };

  /** Shows a film to everyone, from where it was if it's the one from before a refresh or under the last host. */
  const pickFilm = async (file: File) => {
    const pick = ++picks;
    const isLatest = () => pick === picks && !isOver;
    onStatus({ message: "Reading the file.", error: false });
    const before = lastFilm?.film.name === file.name && lastFilm.film.size === file.size ? lastFilm : undefined;
    const player = new FilmPlayer({
      source: new BlobSource(file),
      video,
      onError: (error) => onStatus({ message: error.message, error: true }),
    });
    let opening: Film["opening"];
    try {
      // If it can't be played, the current film stays
      const canPlay = player.check(before?.settings.hostAudio).then(() => testVideo(player.videoKind));
      [opening] = await Promise.all([findOpening(file, video), canPlay]);
    } catch (error) {
      if (isLatest()) {
        onStatus({ message: errorText(error), error: true });
      }
      return;
    }
    if (!isLatest()) {
      return;
    }
    showing?.player.stop();
    follower.reset();
    const film: Film = { ...(before?.film ?? { filmId: randomId(8), name: file.name, size: file.size }), opening };
    room.changeFilm(film.filmId, player.duration, before?.position);
    const next = (showing = { film, file, player, prints: new Map() });
    sharing.startOver();
    lastFilm = undefined;
    tracks = newTracks(tracks.hostTuning);
    addedLines = [];
    if (before) {
      const { hostAudio, hostSubtitles, hostTuning, addedTracks } = before.settings;
      tracks = { ...tracks, hostAudio, hostSubtitles, hostTuning, subtitles: addedTracks };
      addedLines = before.settings.addedLines;
      player.setAudioDelay(hostTuning.audioDelay);
    }
    sendToAll({ t: "film", film, state: room.state });
    onStatus({
      film,
      report: undefined,
      lastFilm: undefined,
      duration: player.duration,
      convertedAudio: player.convertedAudio,
      message: undefined,
      error: false,
    });
    showMembers();
    tell({ name, did: "film" });
    save();
    await player.start(room.position);
    await readTracks(next);
    const report = await describeFilm(file, player);
    if (showing === next && !isOver) {
      onStatus({ report, ...(report.friends === 0 && { message: TOO_LARGE }) });
    }
  };

  const timers = [
    setInterval(followNow, FOLLOW_INTERVAL),
    setInterval(
      whenMoved(() => room.position, save),
      SAVE_INTERVAL,
    ),
    setInterval(shareStats, STATS_INTERVAL),
  ];
  const signaling = new Signaling(roomId, { t: "host", token }, sealer, {
    onReady: () => undefined,
    onSealed: (from, { body, key }) => {
      const message = parseJson(body, isFromGuest);
      if (message?.kind === "join") {
        lobby.ask(from, key, message);
        if (lobby.requests.length === 1) {
          void signaling.iceServers(); // Takes the server a while the first time, so before anyone is let in
        }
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
    onTransferred: stepDown,
    onStopped: (reason) => (reason === "replaced" ? finish("replaced") : stepDown()),
  });

  onStatus({
    you: HOST_ID,
    requests: [],
    chat: chat.messages,
    message: saved.hostKey === ownKey ? undefined : "You're the host now.",
    lastFilm: lastFilm && { name: lastFilm.film.name, position: lastFilm.position },
  });
  showState();
  showMembers();
  save();
  shareHeirs();
  return {
    isHost: true,
    link: linkTo(saved),
    act: (action) => act(name, action),
    keepPlaying: () => keepPlaying(name),
    resume: followNow,
    letIn: (key) => lobby.letIn(key),
    turnAway: (key) => lobby.turnAway(key),
    remove: (memberId) => lobby.remove(memberId),
    makeHost: (memberId) => void makeHost(memberId),
    pickFilm: (file) => void pickFilm(file),
    addSubtitles: (file) => void addSubtitles(file),
    chooseAudio: (choice) => {
      const player = showing?.player;
      if (player && typeof choice === "number") {
        player.setAudio(choice).then(
          () => setTracks({ hostAudio: player.audioTrack }),
          (error: unknown) => onStatus({ message: errorText(error), error: true }),
        );
      }
    },
    chooseSubtitles: (choice) => choice !== "host" && setTracks({ hostSubtitles: choice }),
    tune: (change) => {
      setTracks({ hostTuning: tuned(change, tracks.hostTuning) });
      showing?.player.setAudioDelay(tracks.hostTuning.audioDelay);
    },
    lines: () => lines,
    say: (text) => say(HOST_ID, name, text),
    end: async () => {
      if (!(await signaling.end())) {
        onStatus({ message: "The room hasn't ended, because the server can't be reached. Try again.", error: true });
        return;
      }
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
