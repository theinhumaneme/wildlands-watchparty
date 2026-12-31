import type { AudioCodec } from "mediabunny";

/** Decoders are large WebAssembly downloads, so each is fetched only when a film needs it. */
const loaders: Partial<Record<AudioCodec, () => Promise<void>>> = {
  ac3: once(async () => (await import("@mediabunny/ac3")).registerAc3Decoder()),
  dts: once(async () => (await import("@mediabunny/dts")).registerDtsDecoder()),
  truehd: once(async () => (await import("@mediabunny/truehd")).registerTrueHdDecoder()),
};
loaders.eac3 = loaders.ac3;

export async function loadAudioDecoder(codec: AudioCodec | null): Promise<void> {
  await (codec && loaders[codec]?.());
}

function once(load: () => Promise<void>): () => Promise<void> {
  let loaded: Promise<void> | undefined;
  return () => (loaded ??= load());
}
