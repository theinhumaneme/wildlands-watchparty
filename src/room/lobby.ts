import { randomId } from "../../shared/bytes";
import { DENIED_WAIT, HEIRS_MAX, ROOM_SIZE } from "../../shared/constants";
import type { Approved } from "../../shared/control";
import type { JoinRequest, Result } from "../../shared/entry";

export interface Member {
  id: string;
  name: string;
  key: string;
  /** Their current ID on the room server, or null while they're not connected to it. */
  peerId: string | null;
}

export interface Request {
  peerId: string;
  name: string;
  key: string;
  nonce: string;
}

export interface LobbyEvents {
  answer: (peerId: string, nonce: string, result: Result) => void;
  /** Connect to this member, dropping any connection they already had. */
  connect: (member: Member) => void;
  /** This member is out of the room. */
  disconnect: (member: Member) => void;
  /** The same guest came back under a new peer ID, so the old one is no longer them. */
  replaced: (oldPeerId: string) => void;
  removed: (peerId: string) => void;
  changed: () => void;
}

/** Decides who gets into the room. Guests are recognized by their public key, because names aren't verified. */
export class Lobby {
  private pending: Request[] = [];
  private readonly inRoom = new Map<string, Member>();
  /** The hash of the token each of them would take over with, by key, longest known first. */
  private readonly heirs: Map<string, string | null>;
  private readonly deniedAt = new Map<string, number>();

  constructor(
    private readonly events: LobbyEvents,
    private readonly now: () => number,
    /** Everyone who was let in before, by this host or an earlier one. */
    approved: readonly Approved[] = [],
    private banned: readonly string[] = [],
  ) {
    this.heirs = new Map(approved.map(({ key, heir }) => [key, heir]));
  }

  get approved(): Approved[] {
    return [...this.heirs].slice(0, HEIRS_MAX).map(([key, heir]) => ({ key, heir }));
  }

  /** The keys of those who were put out and not let in again, so that nobody accepts them as the host. */
  get removed(): string[] {
    return [...this.banned];
  }

  heirOf(key: string): string | null {
    return this.heirs.get(key) ?? null;
  }

  setHeir(key: string, heir: string): void {
    if (this.heirs.has(key)) {
      this.heirs.set(key, heir);
    }
  }

  /** Requests the host hasn't answered, oldest first. */
  get requests(): readonly Request[] {
    return this.pending;
  }

  /** Those who have been known the longest come first. */
  get members(): Member[] {
    const known = [...this.heirs.keys()];
    return [...this.inRoom.values()].sort((a, b) => known.indexOf(a.key) - known.indexOf(b.key));
  }

  ask(peerId: string, key: string, { name, nonce }: JoinRequest): void {
    const request = { peerId, name, key, nonce };
    if (this.heirs.has(key)) {
      this.admit(request);
      return;
    }
    if (this.now() - (this.deniedAt.get(key) ?? -Infinity) < DENIED_WAIT) {
      return;
    }
    if (this.isFull()) {
      this.events.answer(peerId, nonce, "full");
      return;
    }
    // Asking again, for example after a refresh, keeps the same place in line
    const index = this.pending.findIndex((other) => other.key === key);
    this.pending = index === -1 ? [...this.pending, request] : this.pending.with(index, request);
    this.events.changed();
  }

  letIn(key: string): void {
    const request = this.takeRequest(key);
    if (request) {
      this.admit(request);
      this.events.changed();
    }
  }

  turnAway(key: string): void {
    const request = this.takeRequest(key);
    if (request) {
      this.deniedAt.set(key, this.now());
      this.events.answer(request.peerId, request.nonce, "denied");
      this.events.changed();
    }
  }

  /** Puts a member out and withdraws their approval. */
  remove(memberId: string): void {
    const member = this.inRoom.get(memberId);
    if (member) {
      this.heirs.delete(member.key);
      this.banned = [...this.banned, member.key].slice(-HEIRS_MAX);
      if (member.peerId) {
        this.events.removed(member.peerId);
      }
      this.leave(memberId);
    }
  }

  /** Frees a member's place. They're still approved, so they can come back without asking. */
  leave(memberId: string): void {
    const member = this.inRoom.get(memberId);
    if (member) {
      this.inRoom.delete(memberId);
      this.events.disconnect(member);
      this.events.changed();
    }
  }

  /** A peer left the room server. Returns the member it was, who may still have a working connection to the host. */
  peerGone(peerId: string): Member | undefined {
    const waiting = this.pending.length;
    this.pending = this.pending.filter((request) => request.peerId !== peerId);
    if (this.pending.length !== waiting) {
      this.events.changed();
    }
    const member = this.members.find((other) => other.peerId === peerId);
    if (member) {
      member.peerId = null;
    }
    return member;
  }

  private admit({ peerId, name, key, nonce }: Request): void {
    let member = this.members.find((other) => other.key === key);
    if (!member && this.isFull()) {
      this.events.answer(peerId, nonce, "full");
      return;
    }
    if (member?.peerId && member.peerId !== peerId) {
      this.events.replaced(member.peerId);
    }
    member ??= { id: randomId(8), name, key, peerId };
    Object.assign(member, { name, peerId });
    this.heirs.set(key, this.heirOf(key));
    this.banned = this.banned.filter((other) => other !== key);
    this.inRoom.set(member.id, member);
    this.events.answer(peerId, nonce, "approved");
    this.events.connect(member);
    this.events.changed();
  }

  private takeRequest(key: string): Request | undefined {
    const request = this.pending.find((other) => other.key === key);
    this.pending = this.pending.filter((other) => other !== request);
    return request;
  }

  private isFull(): boolean {
    return this.inRoom.size + 1 >= ROOM_SIZE;
  }
}
