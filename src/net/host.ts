import { BlobSource } from "mediabunny";
import { randomBytes, randomId } from "../../shared/bytes";
import { isToHost, type Film, type RoomState, type ToGuest } from "../../shared/control";
import { HOST_ID } from "../../shared/signaling";
import { isFromGuest, type FromHost } from "../../shared/entry";
import { parseJson } from "../../shared/validate";
import { createSigningKeys, deriveSignalingKey, formatFragment, hashPublicKey } from "../crypto/keys";
import { Sealer } from "../crypto/sealing";
import { FilmPlayer } from "../media/player";
import { applyAction } from "../room/clock";
import { follow, FOLLOW_INTERVAL } from "../room/follow";
import { Lobby, type Member } from "../room/lobby";
import { serveFilm } from "./film";
import { Peer } from "./peer";
import { Signaling } from "./signaling";
import type { HostSession, OnStatus } from "./status";

interface Connection {
  number: number;
  peer: Peer;
  control: RTCDataChannel;
}

/** Runs the room: plays the file here, decides who gets in, and serves the film to them. */
export async function hostRoom(
  name: string,
  file: File,
  video: HTMLVideoElement,
  onStatus: OnStatus,
): Promise<HostSession> {
  const film: Film = { filmId: randomId(8), name: file.name, size: file.size };
  let state: RoomState = { rev: 0, filmId: film.filmId, running: false, position: 0, hostTime: performance.now() };

  const player = new FilmPlayer({
    source: new BlobSource(file),
    video,
    onError: (error) => onStatus({ message: error.message, error: true }),
  });
  await player.start();
  const followNow = () => follow(video, state, performance.now(), player.duration);
  const timer = setInterval(followNow, FOLLOW_INTERVAL);

  const roomId = randomId(16);
  const roomSecret = randomBytes(32);
  const keys = await createSigningKeys();
  const hostKeyHash = await hashPublicKey(keys.publicKey);
  const sealer = new Sealer(roomId, await deriveSignalingKey(roomSecret, roomId), keys);
  const sendTo = (peerId: string, message: FromHost) => signaling.sendTo(peerId, message);

  const connections = new Map<string, Connection>();
  let lastNumber = 0;

  const disconnect = (memberId: string) => {
    const connection = connections.get(memberId);
    connections.delete(memberId);
    connection?.peer.close();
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
    connections.set(member.id, { number, peer, control });
    serveFilm(peer.pc.createDataChannel("film"), film.filmId, file);
    control.onopen = () => {
      send(control, { t: "members", members: everyone(), you: member.id });
      send(control, { t: "film", film });
      send(control, { t: "state", state });
    };
    control.onclose = () => lost(member, number);
    control.onmessage = ({ data }) => {
      const message = parseJson(data, isToHost);
      if (message?.t === "ping") {
        send(control, { t: "pong", sentAt: message.sentAt, hostTime: performance.now() });
      } else if (message) {
        act(message.action);
      }
    };
    peer.offer();
  };

  /** A connection ended. If the guest is still on the server, it's worth another try. */
  const lost = (member: Member, number: number) => {
    if (connections.get(member.id)?.number !== number) {
      return;
    }
    disconnect(member.id);
    if (member.peerId) {
      void connect(member);
    } else {
      lobby.leave(member.id);
    }
  };

  const everyone = () => [{ id: HOST_ID, name }, ...lobby.members.map(({ id, name }) => ({ id, name }))];

  const showPeople = () => {
    const members = everyone();
    onStatus({ requests: [...lobby.requests], members, you: HOST_ID });
    for (const [you, { control }] of connections) {
      send(control, { t: "members", members, you });
    }
  };

  const lobby = new Lobby(
    {
      answer: (peerId, nonce, result) => sendTo(peerId, { kind: "decision", nonce, result }),
      connect: (member) => void connect(member),
      disconnect: ({ id }) => disconnect(id),
      replaced: (peerId) => sendTo(peerId, { kind: "closed", reason: "replaced" }),
      removed: (peerId) => sendTo(peerId, { kind: "closed", reason: "removed" }),
      changed: showPeople,
    },
    () => performance.now(),
  );

  const signaling = new Signaling(roomId, { t: "host", token: randomId(32) }, sealer, {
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
    onStopped: (reason) => onStatus({ message: `The room server refused this room (${reason}).`, error: true }),
  });

  const act: HostSession["act"] = (action) => {
    state = applyAction(state, action, performance.now(), player.duration);
    onStatus({ running: state.running });
    followNow();
    for (const { control } of connections.values()) {
      send(control, { t: "state", state });
    }
  };

  onStatus({
    film,
    duration: player.duration,
    running: false,
    convertedAudio: player.convertedAudio,
  });
  showPeople();
  return {
    link: `${location.origin}/r/${roomId}#${formatFragment({ roomSecret, hostKeyHash })}`,
    act,
    resume: followNow,
    letIn: (key) => lobby.letIn(key),
    turnAway: (key) => lobby.turnAway(key),
    remove: (memberId) => lobby.remove(memberId),
    close: () => {
      clearInterval(timer);
      signaling.close();
      [...connections.keys()].forEach(disconnect);
      player.stop();
    },
  };
}

function send(channel: RTCDataChannel, message: ToGuest): void {
  if (channel.readyState === "open") {
    channel.send(JSON.stringify(message));
  }
}

