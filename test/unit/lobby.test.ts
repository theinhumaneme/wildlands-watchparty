import { beforeEach, describe, expect, it } from "vitest";
import { DENIED_WAIT } from "../../shared/constants";
import { isFromGuest, isFromHost, cleanName } from "../../shared/entry";
import { mayHost } from "../../src/net/guest";
import { Entry } from "../../src/room/entry";
import { Lobby } from "../../src/room/lobby";

let now: number;
let log: string[];
let lobby: Lobby;

beforeEach(() => {
  now = 1_000_000;
  log = [];
  lobby = new Lobby(
    {
      answer: (peerId, nonce, result) => log.push(`${peerId} ${nonce} ${result}`),
      connect: ({ name }) => log.push(`connect ${name}`),
      disconnect: ({ name }) => log.push(`disconnect ${name}`),
      replaced: (peerId) => log.push(`replaced ${peerId}`),
      removed: (peerId) => log.push(`removed ${peerId}`),
      changed: () => undefined,
    },
    () => now,
  );
});

/** Asks as a guest whose key and first peer ID are their lowercase name. */
const ask = (name: string, peerId = name.toLowerCase(), nonce = "n1") =>
  lobby.ask(peerId, name.toLowerCase(), { kind: "join", name, nonce });
const waiting = () => lobby.requests.map(({ name }) => name);
const people = () => lobby.members.map(({ name }) => name);
const fill = () => {
  for (const name of ["A", "B", "C", "D", "E", "F", "G", "H", "I"]) {
    ask(name);
    lobby.letIn(name.toLowerCase());
  }
  log = [];
};

describe("the host's side", () => {
  it("remembers who may take over, longest known first, until they're removed", () => {
    for (const name of ["Sam", "Alex"]) {
      ask(name);
      lobby.letIn(name.toLowerCase());
    }
    lobby.setHeir("alex", "hash");
    lobby.setHeir("stranger", "hash");
    expect(lobby.approved).toEqual([
      { key: "sam", heir: null },
      { key: "alex", heir: "hash" },
    ]);
    lobby.leave(lobby.members[1]!.id);
    ask("Alex", "p2");
    expect(lobby.heirOf("alex")).toBe("hash");
    lobby.remove(lobby.members[0]!.id);
    expect(lobby.approved).toEqual([{ key: "alex", heir: "hash" }]);
  });

  it("does nothing until the host answers, and lists requests in order", () => {
    ask("Sam");
    ask("Alex");
    expect(waiting()).toEqual(["Sam", "Alex"]);
    expect(log).toEqual([]);
  });

  it("answers with the request's own nonce before connecting", () => {
    ask("Sam", "p1", "abc");
    lobby.letIn("sam");
    expect(log).toEqual(["p1 abc approved", "connect Sam"]);
    expect(waiting()).toEqual([]);
    expect(people()).toEqual(["Sam"]);
  });

  it("allows two people with the same name", () => {
    lobby.ask("p1", "key1", { kind: "join", name: "Sam", nonce: "n" });
    lobby.ask("p2", "key2", { kind: "join", name: "Sam", nonce: "n" });
    lobby.letIn("key1");
    lobby.letIn("key2");
    expect(people()).toEqual(["Sam", "Sam"]);
  });

  it("says it's full without asking the host", () => {
    fill();
    ask("Eve");
    expect(log).toEqual(["eve n1 full"]);
    expect(waiting()).toEqual([]);
  });

  it("says it's full if the last place went while they waited", () => {
    ask("Eve");
    fill();
    lobby.letIn("eve");
    expect(log).toEqual(["eve n1 full"]);
    expect(people()).toHaveLength(9);
  });

  it("lets an approved guest back in without asking", () => {
    ask("Sam");
    lobby.letIn("sam");
    const { id } = lobby.members[0]!;
    lobby.peerGone("sam");
    lobby.leave(id);
    log = [];
    ask("Sam", "p2", "n2");
    expect(log).toEqual(["p2 n2 approved", "connect Sam"]);
  });

  it("doesn't let an approved guest back in when there's no space", () => {
    ask("Sam");
    lobby.letIn("sam");
    lobby.leave(lobby.members[0]!.id);
    fill();
    ask("Sam", "p2");
    expect(log).toEqual(["p2 n1 full"]);
  });

  it("gives a guest who opens a second tab one place, in the new tab", () => {
    fill();
    ask("A", "p2", "n2");
    expect(log).toEqual(["replaced a", "p2 n2 approved", "connect A"]);
    expect(people()).toHaveLength(9);
  });

  it("ignores a guest who was turned away for 60 seconds", () => {
    ask("Sam");
    lobby.turnAway("sam");
    expect(log).toEqual(["sam n1 denied"]);
    now += DENIED_WAIT - 1;
    ask("Sam", "p2");
    expect(waiting()).toEqual([]);
    now += 1;
    ask("Sam", "p2");
    expect(waiting()).toEqual(["Sam"]);
  });

  it("remembers who was removed until they're let in again", () => {
    ask("Sam");
    lobby.letIn("sam");
    lobby.remove(lobby.members[0]!.id);
    expect(lobby.removed).toEqual(["sam"]);
    ask("Sam", "sam-2");
    expect(lobby.removed).toEqual(["sam"]);
    lobby.letIn("sam");
    expect(lobby.removed).toEqual([]);
  });

  it("removes a member and makes them ask again", () => {
    ask("Sam");
    lobby.letIn("sam");
    log = [];
    lobby.remove(lobby.members[0]!.id);
    expect(log).toEqual(["removed sam", "disconnect Sam"]);
    ask("Sam", "p2");
    expect(waiting()).toEqual(["Sam"]);
    expect(people()).toEqual([]);
  });

  it("keeps a guest's place in line when they refresh, and drops them when they leave", () => {
    ask("Sam");
    ask("Alex");
    ask("Sam", "p2");
    expect(waiting()).toEqual(["Sam", "Alex"]);
    lobby.peerGone("sam"); // The old tab
    expect(waiting()).toEqual(["Sam", "Alex"]);
    lobby.peerGone("p2");
    expect(waiting()).toEqual(["Alex"]);
  });
});

describe("the guest's side", () => {
  const decide = (entry: Entry, nonce: string, result: "approved" | "denied" | "full") =>
    entry.decide({ kind: "decision", nonce, result });

  it("accepts only an answer to its latest request", () => {
    const entry = new Entry("Sam", () => now);
    const old = entry.ask()!;
    const latest = entry.ask()!;
    expect(decide(entry, old.nonce, "approved")).toBe(false);
    expect(entry.state.at).toBe("waiting");
    expect(decide(entry, latest.nonce, "approved")).toBe(true);
    expect(entry.state.at).toBe("approved");
    expect(decide(entry, latest.nonce, "denied")).toBe(false);
  });

  it("waits 60 seconds after being turned away", () => {
    const entry = new Entry("Sam", () => now);
    decide(entry, entry.ask()!.nonce, "denied");
    expect(entry.asksAgain).toBe(false);
    now += DENIED_WAIT - 1;
    expect(entry.ask()).toBeNull();
    now += 1;
    expect(entry.ask()).not.toBeNull();
  });

  it("repeats a request only until it's answered", () => {
    const entry = new Entry("Ana", () => 0);
    const request = entry.ask()!;
    expect(entry.unanswered).toEqual(request);
    entry.decide({ kind: "decision", nonce: request.nonce, result: "denied" });
    expect(entry.unanswered).toBeUndefined();
  });

  it("asks again by itself only while waiting or let in", () => {
    const entry = new Entry("Sam", () => now);
    expect(entry.asksAgain).toBe(true);
    decide(entry, entry.ask()!.nonce, "approved");
    expect(entry.asksAgain).toBe(true);
    entry.close("removed");
    expect(entry.asksAgain).toBe(false);
  });
});

describe("message checks", () => {
  const nonce = "a".repeat(22);

  it("don't let a guest send what only the host may", () => {
    expect(isFromGuest({ kind: "decision", nonce, result: "approved" })).toBe(false);
    expect(isFromGuest({ kind: "connect", conn: 1, iceServers: [] })).toBe(false);
    expect(isFromGuest({ kind: "closed", reason: "removed" })).toBe(false);
  });

  it.each(["", " ", "a".repeat(41), " Sam", "Sam\n", "S\u202Eam", 5, null])("refuse the name %j", (name) => {
    expect(isFromGuest({ kind: "join", name, nonce })).toBe(false);
  });

  it("accept real messages", () => {
    expect(isFromGuest({ kind: "join", name: "Zoë 李", nonce })).toBe(true);
    expect(isFromHost({ kind: "decision", nonce, result: "full" })).toBe(true);
    expect(
      isFromHost({ kind: "signal", conn: 1, signal: { ice: { candidate: "x", sdpMid: null, sdpMLineIndex: 0 } } }),
    ).toBe(true);
    expect(isFromHost({ kind: "signal", conn: 1, signal: { sdp: { type: "rollback", sdp: "" } } })).toBe(false);
  });

  it("clean names people type", () => {
    expect(cleanName("  Sam \t  Lee\u202E ")).toBe("Sam Lee");
    expect(cleanName("x".repeat(50))).toHaveLength(40);
  });
});

describe("mayHost", () => {
  const room = { approved: [{ key: "alex", heir: null }], removed: ["sam"], hostKey: "kim" };
  const chain = (...keys: string[]) => keys.map((pub) => ({ pub, sig: "" }));

  it("turns down someone who was removed, and whoever they'd make the host", () => {
    expect(mayHost(room, "sam", chain("creator", "sam"))).toBe(false);
    expect(mayHost(room, "sams-friend", chain("creator", "sam", "sams-friend"))).toBe(false);
  });

  it("accepts everyone else, also those they had made the host before", () => {
    expect(mayHost(room, "new", chain("creator", "new"))).toBe(true);
    expect(mayHost(room, "kim", chain("creator", "sam", "kim"))).toBe(true);
    expect(mayHost(room, "alex", chain("creator", "sam", "kim", "alex"))).toBe(true);
  });
});
