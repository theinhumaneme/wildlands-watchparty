/** What an AAC frame holds for each channel configuration: single channels, pairs, and the one for low frequencies. */
const LAYOUTS: Record<number, ("single" | "pair" | "low")[]> = {
  1: ["single"],
  2: ["pair"],
  3: ["single", "pair"],
  4: ["single", "pair", "single"],
  5: ["single", "pair", "pair"],
  6: ["single", "pair", "pair", "low"],
  7: ["single", "pair", "pair", "pair", "low"],
};
const IDS = { single: "000", pair: "001", low: "011" };
const END = "111";
/** One silent channel: no gain, one long window that covers no frequencies, and no extra tools. */
const CHANNEL = "00000000" + "0" + "00" + "0" + "000000" + "0" + "0" + "0" + "0";

/**
 * A silent AAC frame that fits a track with this `AudioSpecificConfig` (ISO 14496-3), or null if it's of a kind this
 * doesn't know.
 */
export function silentAac(config: Uint8Array): Uint8Array | null {
  const bits = [...config].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const hasOwnRate = bits.slice(5, 9) === "1111";
  const channels = parseInt(bits.slice(hasOwnRate ? 33 : 9).slice(0, 4), 2);
  const layout = LAYOUTS[channels];
  const isKnown = ["00010", "00101", "11101"].includes(bits.slice(0, 5)); // LC, and HE-AAC which builds on it
  if (!layout || !isKnown) {
    return null;
  }
  const used = { single: 0, pair: 0, low: 0 };
  const elements = layout.map((kind) => {
    const tag = (used[kind]++).toString(2).padStart(4, "0");
    return IDS[kind] + tag + (kind === "pair" ? `0${CHANNEL}${CHANNEL}` : CHANNEL);
  });
  const frame = elements.join("") + END;
  const bytes = frame.padEnd(Math.ceil(frame.length / 8) * 8, "0").match(/.{8}/g)!;
  return Uint8Array.from(bytes, (byte) => parseInt(byte, 2));
}
