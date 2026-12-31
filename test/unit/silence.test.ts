import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { silentAac } from "../../src/media/silence";

/** Decodes frames with ffmpeg, wrapped so that each says its channel configuration. */
function decode(frame: Uint8Array, channels: number): Buffer {
  const length = frame.length + 7;
  const header = [
    0xff,
    0xf1,
    0x4c | (channels >> 2), // LC at 48 kHz
    ((channels & 3) << 6) | (length >> 11),
    (length >> 3) & 0xff,
    ((length & 7) << 5) | 0x1f,
    0xfc,
  ];
  const input = Buffer.concat(Array.from({ length: 10 }, () => Buffer.from([...header, ...frame])));
  const args = ["-v", "error", "-xerror", "-f", "aac", "-i", "-", "-f", "s16le", "-"];
  return execFileSync("ffmpeg", args, { input, stdio: ["pipe", "pipe", "pipe"] });
}

it("makes AAC frames that decode to exact silence, for every channel layout", () => {
  for (let channels = 1; channels <= 7; channels++) {
    const frame = silentAac(Uint8Array.from([0x11, 0x80 | (channels << 3)]))!;
    const sound = decode(frame, channels);
    expect(sound.length, `${channels}`).toBe(10 * 1024 * 2 * (channels === 7 ? 8 : channels));
    expect(sound.every((byte) => byte === 0)).toBe(true);
  }
});

it("leaves alone what it doesn't know", () => {
  expect(silentAac(Uint8Array.from([0x11, 0x80]))).toBeNull(); // Its own channel layout
  expect(silentAac(Uint8Array.from([0xf9, 0x90]))).toBeNull(); // Another kind of AAC
  expect(silentAac(new Uint8Array())).toBeNull();
});
