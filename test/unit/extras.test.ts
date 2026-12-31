import { describe, expect, it } from "vitest";
import { chosen, inBatches, isTracks, tuned, USUAL_TUNING } from "../../shared/tracks";
import { CHAT_BURST, CHAT_BURST_TIME, CHAT_KEPT, CHAT_MAX } from "../../shared/constants";
import { friendsFor } from "../../src/media/check";
import { videoKind } from "../../src/media/codec";
import { trackLabel } from "../../src/media/labels";
import { Speed } from "../../src/net/stats";
import { Chat, cleanChat, withMessages } from "../../src/room/chat";

describe("chat", () => {
  it("cleans what people send", () => {
    expect(cleanChat("  a\0b\r\nc\t ")).toBe("ab\nc");
    expect(cleanChat(" \n ")).toBe("");
    expect(cleanChat("x".repeat(CHAT_MAX + 5))).toHaveLength(CHAT_MAX);
  });

  it("limits each person separately, and only for a while", () => {
    let now = 0;
    const chat = new Chat(() => now);
    const say = (id: string) => chat.add(id, id, "hi", now) !== null;
    expect(Array.from({ length: CHAT_BURST + 1 }, () => say("a"))).toEqual([...Array(CHAT_BURST).fill(true), false]);
    expect(say("b")).toBe(true);
    now = CHAT_BURST_TIME;
    expect(say("a")).toBe(true);
  });

  it("numbers messages upwards, keeps the newest, and adds each one once", () => {
    let now = 1000;
    const chat = new Chat(() => now);
    for (let i = 0; i < CHAT_KEPT + 10; i++) {
      now += CHAT_BURST_TIME;
      chat.add("a", "Ana", String(i), 5); // A clock that stands still
    }
    const ids = chat.messages.map(({ id }) => id);
    expect(ids).toHaveLength(CHAT_KEPT);
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
    expect(withMessages(chat.messages.slice(0, -3), chat.messages.slice(-8))).toEqual(chat.messages);
  });
});

describe("tracks", () => {
  it("follows the host unless someone chose, also when they chose none", () => {
    expect([chosen("host", 2), chosen(1, 2), chosen(null, 2)]).toEqual([2, 1, null]);
  });

  it("uses someone's own settings one by one, also when they're zero", () => {
    const host = { audioDelay: 1, subtitleDelay: 2, subtitleSize: 150, subtitlePosition: 50 };
    expect(tuned({ audioDelay: 0, subtitleSize: undefined }, host)).toEqual({ ...host, audioDelay: 0 });
  });

  it("refuses badly shaped lists", () => {
    const good = {
      audio: [{ id: 0, label: "A" }],
      subtitles: [],
      hostAudio: 0,
      hostSubtitles: null,
      hostTuning: USUAL_TUNING,
    };
    expect(isTracks(good)).toBe(true);
    expect(isTracks({ ...good, hostAudio: "0" })).toBe(false);
    expect(isTracks({ ...good, hostTuning: { ...USUAL_TUNING, subtitleSize: 9999 } })).toBe(false);
    expect(isTracks({ ...good, hostTuning: { ...USUAL_TUNING, audioDelay: "1" } })).toBe(false);
    expect(isTracks({ ...good, audio: [{ id: 0, label: {} }] })).toBe(false);
  });

  it("splits by bytes, not characters, and loses nothing", () => {
    const items = Array.from({ length: 50 }, (_, i) => `${i}日本語`);
    const batches = inBatches(items, 100);
    expect(batches.flat()).toEqual(items);
    for (const batch of batches) {
      expect(new TextEncoder().encode(JSON.stringify(batch)).length).toBeLessThanOrEqual(101);
    }
  });

  it("labels tracks by language, name and format", () => {
    expect(trackLabel(0, "ger", null, "AC3 5.1")).toBe("German (AC3 5.1)");
    expect(trackLabel(1, "eng", " Commentary ", "AAC stereo")).toBe("English, Commentary (AAC stereo)");
    expect(trackLabel(2, "und", null, "SRT")).toBe("Track 3 (SRT)");
    expect(trackLabel(3, "?!", null, "SRT")).toBe("?! (SRT)");
  });
});

describe("file check", () => {
  it("counts the friends a film suits", () => {
    const at = (megabits: number) => friendsFor(megabits * 1e6);
    expect([5, 10, 10.1, 13, 20, 40, 41].map(at)).toEqual([4, 4, 3, 3, 2, 1, 0]);
  });

  it("tells kinds of video apart", () => {
    const kinds = ["avc1.640028", "hvc1.1.6.L120.90", "hev1.2.4.L150.B0", "hvc1.2.4.L120.90"].map(videoKind);
    expect(kinds).toEqual(["h264", "hevc", "hevc10", "hevc10"]);
  });
});

it("measures speed over the last few seconds only", () => {
  const speed = new Speed();
  expect(speed.perSecond).toBe(0);
  for (let second = 0; second <= 20; second++) {
    speed.add(second * 1000, second <= 10 ? second * 1000 : 10_000 + (second - 10) * 50);
  }
  expect(speed.perSecond).toBeCloseTo(50);
});
