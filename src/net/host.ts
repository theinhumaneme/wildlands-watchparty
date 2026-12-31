import { BlobSource } from "mediabunny";
import { randomBytes, randomId } from "../../shared/bytes";
import { SAVE_INTERVAL } from "../../shared/constants";
import { isToHost, type Film, type Notice, type Person, type ToGuest } from "../../shared/control";
import { isFromGuest, type FromHost } from "../../shared/entry";
import { HOST_ID } from "../../shared/signaling";
import { parseJson } from "../../shared/validate";
import { createSigningKeys, deriveSignalingKey, formatFragment, hashPublicKey } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { deleteRoom, saveRoom, type SavedRoom } from "../crypto/store";
import { FilmPlayer } from "../media/player";
import { Authority } from "../room/authority";
import { Follower, FOLLOW_INTERVAL } from "../room/follow";
import { Lobby, type Member } from "../room/lobby";
import { serveFilm } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import { errorText, type HostSession, type OnStatus, type Status } from "./status";

interface Connection {
  number: number;
  peer: Peer;
  control: RTCDataChannel;
  /** Whether it ever worked. */
  isOpen: boolean;
}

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
  await player.check();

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
      saveRoom({ roomId, roomSecret, keys, token, name, film, position, approvedKeys, savedAt: Date.now() }).catch(
        (error: unknown) => console.warn("[host] this browser won't save the room", error),
      );
    }
  };

  const room = new Authority(film.filmId, player.duration, isSameFilm ? saved.position : 0, () => performance.now(), () => {
    const { state } = room;
    showState();
    // Changing films sends the new state along with the film
    if (state.filmId === film.filmId) {
      sendToAll({ t: "state", state });
      followNow();
    }
    save();
  });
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
    const connection: Connection = { number, peer, control, isOpen: false };
    connections.set(member.id, connection);
    serveFilm(peer.pc.createDataChannel("film"), () => ({ filmId: film.filmId, file }));
    control.onopen = () => {
      connection.isOpen = true;
      send(control, { t: "welcome", members: everyone(), you: member.id, film, state: room.state });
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
        case "status":
          return message.film === film.filmId ? report(member.id, message.status) : undefined;
      }
    };
    peer.offer();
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
    sendToAll({ t: "film", film, state: room.state });
    showFilm();
    showMembers();
    tell({ name, did: "film" });
    save();
    await player.start();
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
  const timers = [setInterval(followNow, FOLLOW_INTERVAL), setInterval(save, SAVE_INTERVAL)];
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

  onStatus({ you: HOST_ID, requests: [] });
  showFilm();
  showState();
  showMembers();
  save();
  return {
    link: `${location.origin}/r/${roomId}#${formatFragment({ roomSecret, hostKeyHash })}`,
    act: (action) => act(name, action),
    keepPlaying: () => keepPlaying(name),
    resume: followNow,
    letIn: (key) => lobby.letIn(key),
    turnAway: (key) => lobby.turnAway(key),
    remove: (memberId) => lobby.remove(memberId),
    changeFilm,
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
