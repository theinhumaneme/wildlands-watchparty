/*
 * Adapted from howardchung/watchparty, src/utils/clientTranscode.ts (MIT).
 * See licenses/howardchung-watchparty.txt.
 *
 * Changed: the video is only ever copied, packets keep the film's own timestamps, the buffer is limited by size as
 * well as time, a seek outside the buffer cancels the reads it made useless, and iPhone's ManagedMediaSource is used
 * where there is no MediaSource.
 */
import {
  AudioSample,
  ALL_FORMATS,
  AppendOnlyStreamTarget,
  AudioSampleSink,
  AudioSampleSource,
  canEncodeAudio,
  EncodedAudioPacketSource,
  type EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type AudioSource,
  type InputAudioTrack,
  type InputVideoTrack,
  type Source,
} from "mediabunny";
import {
  BUFFER_AHEAD_BYTES,
  BUFFER_AHEAD_MOST,
  BUFFER_AHEAD_SECONDS,
  BUFFER_BEHIND,
  DELAY_MERGE,
  PLAYABLE_AHEAD,
} from "../../shared/constants";
import type { AudioTrack } from "../../shared/tracks";
import { cannotPlay, videoKind, type VideoKind } from "./codec";
import { loadAudioDecoder } from "./decoders";
import { silentAac } from "./silence";
import { trackLabel } from "./labels";

/** Browsers start playing when the playhead is this close to loaded film, in seconds. */
const GAP_TOLERANCE = 0.1;
/** A seek this far past the last packet read, in seconds, waits for it instead of restarting. */
const CATCH_UP = 2;
/** How often to start again after something went wrong before giving up, within how long, and after what pause. */
const RETRIES = 3;
const RETRIES_WITHIN = 60_000;
const RETRY_PAUSE = 1000;
/** Converted sound comes out at most this much later than it goes in, in seconds. */
const SOUND_LATER = 1;
/** How often to check for room in the buffer, in milliseconds. */
const WAIT_STEP = 250;
/** With a full read-ahead and still nothing loaded after this long, in milliseconds, the browser can't use the film. */
const UNUSABLE_AFTER = 3000;
const CHANNELS: Record<number, string> = { 1: "mono", 2: "stereo", 6: "5.1", 8: "7.1" };
const CONVERTED_AUDIO = { numberOfChannels: 2, sampleRate: 48_000 };
const CONVERTED_CODECS = [
  { codec: "aac", mime: "mp4a.40.2" },
  { codec: "opus", mime: "opus" },
] as const;

declare global {
  interface Window {
    ManagedMediaSource?: typeof MediaSource;
  }
}

export interface FilmPlayerOptions {
  source: Source;
  video: HTMLVideoElement;
  /** Drops reads still in progress. Called when a seek makes them useless. */
  cancelReads?: () => void;
  /** Called if playback breaks after `start` has resolved. */
  onError: (error: Error) => void;
}

/** Packets of one track, in decode order, already in a form the output accepts. */
interface TrackFeed {
  timestamp: number;
  bytes: number;
  /** Whether it's a video frame that playback can start from. */
  keyFrame?: boolean;
  add: () => Promise<void>;
}

interface AudioPlan {
  /** Its place in the film's list of audio tracks. */
  id: number;
  track: InputAudioTrack;
  mime: string;
  /** The codec to convert to, or null to copy the track. */
  convertTo: (typeof CONVERTED_CODECS)[number]["codec"] | null;
}

/** Repackages a film as fragmented MP4 and plays it in a video element, reading only what it needs. */
export class FilmPlayer {
  private readonly input: Input;
  private readonly video: HTMLVideoElement;
  private mediaSource!: MediaSource;
  private sourceBuffer!: SourceBuffer;
  private objectUrl = "";
  private videoTrack!: InputVideoTrack;
  private audio: AudioPlan | null = null;
  private filmDuration = 0;
  private videoMime = "";
  private mime = "";
  /** What the source buffer is set up for. */
  private bufferMime = "";
  private wantedAudio: number | null = null;
  /** Seconds to play the sound later than the film says, or earlier if negative. */
  private audioDelay = 0;
  private isSoundChanged = false;
  private delayTimer: ReturnType<typeof setTimeout> | undefined;

  /** Goes up on every restart. Work that belongs to an older run stops as soon as it notices. */
  private run = 0;
  private pumping: Promise<void> = Promise.resolve();
  /** The span of film the current run has read, in seconds. */
  private runStart = 0;
  private runEnd = 0;
  private failedAt: number[] = [];
  /** Packets read but not played yet, and their total size, used to limit how much is held. */
  private ahead: { timestamp: number; bytes: number }[] = [];
  private bytesAhead = 0;
  /** Times of the key frames read and not yet removed, in seconds. */
  private keyFrames: number[] = [];
  /** Whether film from before the last restart may still be loaded. */
  private clearing = false;
  /** Source buffer operations must not overlap, so they wait for each other here. */
  private bufferQueue: Promise<void> = Promise.resolve();

  constructor(private readonly options: FilmPlayerOptions) {
    this.video = options.video;
    this.input = new Input({ source: options.source, formats: ALL_FORMATS });
  }

  /** The audio track being played, or null if there is none. */
  get audioTrack(): number | null {
    return this.audio?.id ?? null;
  }

  /** Whether the audio had to be converted, and from what. Null when it is copied or there is none. */
  get convertedAudio(): string | null {
    return this.audio?.convertTo ? this.audio.track.codec : null;
  }

  get duration(): number {
    return this.filmDuration;
  }

  /** Makes sure this film can play here, without touching the video element yet. */
  async check(audioTrack?: number | null): Promise<void> {
    if (!(await this.input.canRead())) {
      throw new Error("This isn't a film that can be read, or it's damaged. Choose another MP4 or MKV file.");
    }
    const videoTrack = await this.input.getPrimaryVideoTrack();
    if (videoTrack?.codec !== "avc" && videoTrack?.codec !== "hevc") {
      throw new Error(
        "This file's video isn't H.264 or HEVC, so browsers can't play it. Choose another copy of the film.",
      );
    }
    this.videoTrack = videoTrack;
    this.wantedAudio = audioTrack ?? null;
    this.audio = await this.planAudio(this.wantedAudio);
    this.filmDuration = (await this.input.getDurationFromMetadata()) ?? (await this.input.computeDuration());

    this.videoMime = (await videoTrack.getCodecParameterString()) ?? "";
    this.mime = this.mimeWith(this.audio);
    if (!mediaSourceType()?.isTypeSupported(this.mime)) {
      throw new Error(cannotPlay(this.videoMime));
    }
  }

  /**
   * Plays another audio track from where the film is, or the first one that works if this browser can't play it.
   * Returns once it's known which.
   */
  async setAudio(id: number | null): Promise<void> {
    if (id === this.wantedAudio) {
      return;
    }
    this.wantedAudio = id;
    const plan = await this.planAudio(id);
    if (id === this.wantedAudio && plan?.id !== this.audio?.id && this.run >= 0) {
      this.audio = plan;
      this.mime = this.mimeWith(plan);
      this.isSoundChanged = true;
      this.restart(this.video.currentTime);
    }
  }

  /** The sound is packed again with other times, never converted for this. */
  setAudioDelay(seconds: number): void {
    if (seconds === this.audioDelay) {
      return;
    }
    this.audioDelay = seconds;
    clearTimeout(this.delayTimer);
    if (this.objectUrl && this.audio) {
      this.delayTimer = setTimeout(() => {
        this.isSoundChanged = true;
        this.restart(this.video.currentTime);
      }, DELAY_MERGE);
    }
  }

  private mimeWith(audio: AudioPlan | null): string {
    return `video/mp4; codecs="${[this.videoMime, audio?.mime].filter(Boolean).join(",")}"`;
  }

  get videoKind(): VideoKind {
    return videoKind(this.videoMime);
  }

  /** For example "HEVC, 10-bit, 1920 × 960". */
  async describeVideo(): Promise<string> {
    const isTenBit = this.videoKind === "hevc10" || /^avc[13]\.6E/i.test(this.videoMime);
    const [width, height] = [await this.videoTrack.getDisplayWidth(), await this.videoTrack.getDisplayHeight()];
    const codec = this.videoKind === "h264" ? "H.264" : "HEVC";
    return `${codec}, ${isTenBit ? 10 : 8}-bit, ${width} × ${height}`;
  }

  /** The film's audio tracks, described for people. */
  async audioTracks(): Promise<AudioTrack[]> {
    const tracks = await this.input.getAudioTracks();
    return Promise.all(
      tracks.map(async (track, id) => {
        const channels = await track.getNumberOfChannels();
        const format = [track.codec?.toUpperCase(), CHANNELS[channels] ?? `${channels} channels`].join(" ");
        return { id, label: trackLabel(id, await track.getLanguageCode(), await track.getName(), format) };
      }),
    );
  }

  /** Loads the film into the video element, after `check`. */
  async start(startTime = 0): Promise<void> {
    await this.openMediaSource();
    this.video.addEventListener("seeking", this.onSeeking);
    this.video.addEventListener("waiting", this.onWaiting);
    this.video.addEventListener("error", this.onVideoError);
    this.startAt(startTime);
  }

  private startAt(startTime: number): void {
    const time = Math.min(startTime, this.filmDuration);
    if (time > 0) {
      this.video.currentTime = time;
    }
    this.restart(time);
  }

  /** For a film that was only checked. */
  dispose(): void {
    this.input.dispose();
  }

  stop(): void {
    this.run = -1;
    clearTimeout(this.delayTimer);
    this.video.removeEventListener("seeking", this.onSeeking);
    this.video.removeEventListener("waiting", this.onWaiting);
    this.video.removeEventListener("error", this.onVideoError);
    this.input.dispose();
    if (this.objectUrl) {
      this.video.removeAttribute("src");
      this.video.load();
      URL.revokeObjectURL(this.objectUrl);
    }
  }

  private async openMediaSource(): Promise<void> {
    // iPhone has only ManagedMediaSource, which refuses to open while AirPlay is possible
    if (!window.MediaSource) {
      this.video.disableRemotePlayback = true;
    }
    this.mediaSource = new (mediaSourceType()!)();
    this.objectUrl = URL.createObjectURL(this.mediaSource);
    const opened = new Promise((resolve) => this.mediaSource.addEventListener("sourceopen", resolve, { once: true }));
    this.video.src = this.objectUrl;
    await opened;
    this.mediaSource.duration = this.filmDuration;
    this.sourceBuffer = this.mediaSource.addSourceBuffer(this.mime);
    this.bufferMime = this.mime;
  }

  /** Picks the wanted audio track, or the first one this browser can play, copying it if possible. */
  private async planAudio(wanted: number | null): Promise<AudioPlan | null> {
    const tracks = await this.input.getAudioTracks();
    const first = tracks[wanted ?? -1] ?? (await this.input.getPrimaryAudioTrack());
    if (!first) {
      return null;
    }
    for (const track of [first, ...tracks.filter((other) => other !== first)]) {
      const plan = await planTrack(track, tracks.indexOf(track));
      if (plan) {
        return plan;
      }
    }
    throw new Error("This browser can't play any of this film's audio tracks.");
  }

  /**
   * Sound that's late at the start of the film needs silence before it. When we can't make that in the track's own
   * codec, it's converted, until playback next starts again from further on.
   */
  private async withRoomForSilence(audio: AudioPlan, time: number): Promise<AudioPlan> {
    const isNeeded = !audio.convertTo && time < this.audioDelay && !(await silentFrame(audio.track));
    return (isNeeded && (await planConversion(audio.track, audio.id))) || audio;
  }

  /** Throws away what's loaded and starts again from the last key frame at or before `time`. */
  private restart(time: number): void {
    const run = ++this.run;
    this.runStart = this.runEnd = time;
    this.clearing = true;
    this.options.cancelReads?.();
    const previous = this.pumping;
    this.pumping = previous
      .then(() => this.pump(time, run))
      .catch((error: unknown) => {
        // Canceling its reads makes a replaced run fail, which is expected
        if (run === this.run) {
          void this.recover(error instanceof Error ? error : new Error(String(error)));
        }
      });
  }

  /** Starts again where the film is, because a hiccup shouldn't end it. Gives up when that doesn't help. */
  private async recover(error: Error): Promise<void> {
    const run = ++this.run; // Nothing else restarts it in the meantime
    const time = this.video.currentTime;
    const now = performance.now();
    this.failedAt = [...this.failedAt.filter((at) => now - at < RETRIES_WITHIN), now];
    if (this.failedAt.length > RETRIES) {
      this.options.onError(error);
      this.stop();
      return;
    }
    console.warn("[player] starting again after an error", error);
    await sleep(RETRY_PAUSE);
    await this.pumping;
    if (run !== this.run) {
      return;
    }
    URL.revokeObjectURL(this.objectUrl); // After some errors it can't be used any more
    await this.openMediaSource();
    if (run === this.run) {
      this.startAt(time);
    }
  }

  private async pump(time: number, run: number): Promise<void> {
    const current = () => run === this.run;
    if (!current()) {
      return;
    }
    await this.useBuffer((buffer) => {
      if (this.mediaSource.readyState === "open") {
        buffer.abort(); // Forget any half-finished fragment
      }
      buffer.remove(0, Infinity);
    });
    if (this.isSoundChanged && current()) {
      this.isSoundChanged = false;
      const { currentTime } = this.video;
      this.video.currentTime = currentTime; // Makes the browser forget the sound it has already prepared
    }
    const audio = this.audio && (await this.withRoomForSilence(this.audio, time));
    const mime = this.mimeWith(audio);
    if (mime !== this.bufferMime) {
      await this.useBuffer((buffer) => buffer.changeType(mime));
      this.bufferMime = mime;
    }
    this.clearing = false;
    this.ahead = [];
    this.bytesAhead = 0;
    this.keyFrames = [];

    const packets = new EncodedPacketSink(this.videoTrack);
    // The file's own key frame flags are trusted here. Mediabunny can check them, but in Chrome its check turns down
    // the key frames of "open GOP" H.264, common on Blu-ray, which Chrome can in fact start from.
    const keyPacket = (await packets.getKeyPacket(time)) ?? (await packets.getFirstKeyPacket());
    if (!keyPacket) {
      throw new Error("This film's video has no key frames, so it can't be played.");
    }
    if (!current()) {
      return;
    }
    this.runStart = this.runEnd = keyPacket.timestamp;
    if (keyPacket.timestamp > this.video.currentTime + GAP_TOLERANCE) {
      this.video.currentTime = keyPacket.timestamp; // The film's video starts late
    }

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "fragmented" }),
      target: new AppendOnlyStreamTarget(
        new WritableStream<Uint8Array>({ write: (chunk) => this.append(chunk, current) }),
      ),
    });
    const videoSource = new EncodedVideoPacketSource(this.videoTrack.codec!);
    output.addVideoTrack(videoSource, { rotation: this.videoTrack.rotation });
    const feeds = [videoFeed(this.videoTrack, videoSource, packets, keyPacket)];
    if (audio) {
      const { source, feed } = audioFeed(audio, keyPacket.timestamp, this.audioDelay);
      output.addAudioTrack(source);
      feeds.push(feed);
    }

    try {
      await output.start();
      // Take from whichever track is behind, so each fragment holds matching video and audio
      const heads = await Promise.all(feeds.map((feed) => feed.next()));
      while (current()) {
        let next = -1;
        heads.forEach((head, index) => {
          const best = heads[next];
          if (!head.done && (!best || best.done || head.value.timestamp < best.value.timestamp)) {
            next = index;
          }
        });
        const head = heads[next];
        if (!head || head.done) {
          break;
        }
        const { timestamp, bytes, keyFrame, add } = head.value;
        await this.waitForRoom(current);
        await add();
        this.runEnd = Math.max(this.runEnd, timestamp);
        this.ahead.push({ timestamp, bytes });
        this.bytesAhead += bytes;
        if (keyFrame) {
          this.keyFrames.push(timestamp);
        }
        if (current()) {
          heads[next] = await feeds[next]!.next();
        }
      }
      if (current()) {
        await output.finalize();
        await this.bufferQueue;
        if (current() && this.mediaSource.readyState === "open") {
          this.mediaSource.endOfStream();
        }
      }
    } finally {
      await Promise.all(feeds.map((feed) => feed.return(undefined)));
      if (output.state !== "finalized") {
        await output.cancel();
      }
    }
  }

  private async append(chunk: Uint8Array, current: () => boolean): Promise<void> {
    await this.removeBehind(BUFFER_BEHIND);
    while (current()) {
      try {
        await this.useBuffer((buffer) => {
          if (current()) {
            buffer.appendBuffer(chunk as Uint8Array<ArrayBuffer>);
          }
        });
        return;
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") {
          throw error;
        }
        // The browser allows less than we asked for. Free what's been watched and wait for more to be.
        await this.removeBehind(1);
        await sleep(WAIT_STEP);
      }
    }
  }

  /** How far to load ahead, in seconds. */
  aheadLimit = BUFFER_AHEAD_SECONDS;

  private async waitForRoom(current: () => boolean): Promise<void> {
    for (let waits = 0; current(); waits++) {
      const now = this.video.currentTime;
      while (this.ahead[0] && this.ahead[0].timestamp < now) {
        this.bytesAhead -= this.ahead.shift()!.bytes;
      }
      // Counts what's been read, not what the browser has finished loading, which can be far behind
      if (this.runEnd - now < this.aheadLimit && this.bytesAhead < BUFFER_AHEAD_BYTES) {
        return;
      }
      // Film is only passed to the browser up to a key frame, and only once the sound has got there too, which comes
      // out later when it's converted. Some films have key frames so far apart that stopping at the usual limits would
      // leave too little to play, for good.
      const playable = this.keyFrames.findLast((time) => time <= this.runEnd - SOUND_LATER) ?? this.runStart;
      if (playable - now < PLAYABLE_AHEAD && this.bytesAhead < BUFFER_AHEAD_MOST) {
        return;
      }
      // Some browsers silently drop film they can't start from, such as Firefox with HEVC that has few full key frames
      if (waits * WAIT_STEP >= UNUSABLE_AFTER && this.sourceBuffer.buffered.length === 0) {
        throw new Error("This browser can't start this film from here. Open the link in Chrome or Safari instead.");
      }
      await sleep(WAIT_STEP);
    }
  }

  private async removeBehind(seconds: number): Promise<void> {
    const limit = this.video.currentTime - seconds;
    // Removing a frame also removes every later one that depends on it, so stop at a key frame
    const end = this.keyFrames.findLast((timestamp) => timestamp <= limit);
    const { buffered } = this.sourceBuffer;
    if (end !== undefined && buffered.length > 0 && buffered.start(0) < end - GAP_TOLERANCE) {
      await this.useBuffer((buffer) => buffer.remove(0, end));
      this.keyFrames = this.keyFrames.filter((timestamp) => timestamp >= end);
    }
  }

  /** Runs a source buffer operation after the ones before it, and waits for it to finish. */
  private useBuffer(operation: (buffer: SourceBuffer) => void): Promise<void> {
    const buffer = this.sourceBuffer;
    const result = this.bufferQueue.then(async () => {
      operation(buffer);
      if (buffer.updating) {
        const listeners = new AbortController();
        await new Promise<void>((resolve, reject) => {
          const { signal } = listeners;
          buffer.addEventListener("updateend", () => resolve(), { signal });
          buffer.addEventListener("error", () => reject(new Error("The browser rejected the film's data.")), {
            signal,
          });
        }).finally(() => listeners.abort());
      }
    });
    this.bufferQueue = result.catch(() => undefined);
    return result;
  }

  /** The end of the loaded film around `time`, or `time` itself if nothing is loaded there. */
  private loadedUntil(time: number): number {
    const { buffered } = this.video;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) - GAP_TOLERANCE <= time && time < buffered.end(i)) {
        return buffered.end(i);
      }
    }
    return time;
  }

  private readonly onSeeking = (): void => {
    const { currentTime } = this.video;
    if (needsStartMarks(this.videoTrack) && !this.clearing && this.loadedUntil(currentTime) > currentTime) {
      // It would fail on the frames after a key frame that depend on earlier ones. A new run leaves those out.
      this.restart(currentTime);
    } else {
      this.restartIfMissing(currentTime);
    }
  };

  /** Playback ran dry. That's normal at the end of what's been read, but not after the browser drops data. */
  private readonly onWaiting = (): void => this.restartIfMissing(this.video.currentTime);

  /** The browser gave up on what it was given, for example because the graphics card was reset. */
  private readonly onVideoError = (): void => {
    if (this.run >= 0 && this.video.error) {
      void this.recover(new Error(this.video.error.message || "This browser stopped playing the film."));
    }
  };

  private restartIfMissing(time: number): void {
    const loaded = this.loadedUntil(time) > time;
    const atEnd = time >= this.filmDuration - GAP_TOLERANCE && this.runEnd >= time - CATCH_UP;
    const { buffered } = this.video;
    const loadedEnd = buffered.length > 0 && !this.clearing ? buffered.end(buffered.length - 1) : this.runStart;
    const onItsWay = time >= loadedEnd - GAP_TOLERANCE && time <= this.runEnd + CATCH_UP;
    if (!loaded && !atEnd && !onItsWay) {
      this.restart(time);
    }
  }
}

/** iPhones have only the managed kind. */
export const mediaSourceType = () => window.MediaSource ?? window.ManagedMediaSource;

async function planTrack(track: InputAudioTrack, id: number): Promise<AudioPlan | null> {
  const Implementation = mediaSourceType();
  const mime = await track.getCodecParameterString();
  const fitsMp4 = track.codec !== null && new Mp4OutputFormat().getSupportedCodecs().includes(track.codec);
  if (mime && fitsMp4 && Implementation?.isTypeSupported(`audio/mp4; codecs="${mime}"`)) {
    return { id, track, mime, convertTo: null };
  }
  return planConversion(track, id);
}

async function planConversion(track: InputAudioTrack, id: number): Promise<AudioPlan | null> {
  const Implementation = mediaSourceType();
  await loadAudioDecoder(track.codec);
  if (!(await track.canDecode())) {
    return null;
  }
  for (const candidate of CONVERTED_CODECS) {
    if (
      Implementation?.isTypeSupported(`audio/mp4; codecs="${candidate.mime}"`) &&
      (await canEncodeAudio(candidate.codec, CONVERTED_AUDIO))
    ) {
      return { id, track, mime: candidate.mime, convertTo: candidate.codec };
    }
  }
  return null;
}

const needsStartMarks = (track: InputVideoTrack) => track.codec === "hevc" && navigator.userAgent.includes("Firefox/");

/**
 * Firefox only starts from HEVC key frames of the IDR kind, and most films have just one, at the beginning. Without
 * another it even drops everything when we remove what's been watched. It recognizes them by the type of any part in
 * them, so this adds an empty part of that type. It belongs to layer 63, which decoders have to ignore.
 */
function withStartMark(packet: EncodedPacket): EncodedPacket {
  const mark = [0, 0, 0, 3, (19 << 1) | (63 >> 5), ((63 & 31) << 3) | 1, 0x80];
  const data = new Uint8Array(packet.data.byteLength + mark.length);
  data.set(packet.data);
  data.set(mark, packet.data.byteLength);
  return packet.clone({ data });
}

async function* videoFeed(
  track: InputVideoTrack,
  source: EncodedVideoPacketSource,
  packets: EncodedPacketSink,
  from: EncodedPacket,
): AsyncGenerator<TrackFeed, void> {
  const meta = { decoderConfig: (await track.getDecoderConfig()) ?? undefined };
  const isMarked = needsStartMarks(track);
  for await (const packet of packets.packets(from)) {
    // Frames shown before the first key frame depend on film we skipped
    if (packet.timestamp >= from.timestamp) {
      yield {
        timestamp: packet.timestamp,
        bytes: packet.byteLength,
        keyFrame: packet.type === "key",
        add: () => source.add(isMarked && packet.type === "key" ? withStartMark(packet) : packet, meta),
      };
    }
  }
  source.close();
}

function audioFeed(
  { track, convertTo }: AudioPlan,
  from: number,
  delay: number,
): { source: AudioSource; feed: AsyncGenerator<TrackFeed, void> } {
  if (convertTo) {
    const source = new AudioSampleSource({
      codec: convertTo,
      quality: QUALITY_HIGH,
      transform: CONVERTED_AUDIO,
    });
    return { source, feed: convertedAudioFeed(track, source, from, delay) };
  }
  const source = new EncodedAudioPacketSource(track.codec!);
  return { source, feed: copiedAudioFeed(track, source, from, delay) };
}

/** A frame of silence to use among the track's own, or null if we can't make one for its codec. */
async function silentFrame(track: InputAudioTrack): Promise<Uint8Array | null> {
  const description = track.codec === "aac" ? (await track.getDecoderConfig())?.description : undefined;
  return description ? silentAac(toBytes(description)) : null;
}
const toBytes = (data: AllowSharedBufferSource) =>
  ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);

/**
 * Where to look for the sound that goes with a key frame. In most films the sound for the first few milliseconds comes
 * before the key frame, and to get it the whole part of the film before that would have to be read, often megabytes.
 */
const soundStart = (time: number) => (time > 0 ? time + GAP_TOLERANCE : time);

async function* copiedAudioFeed(
  track: InputAudioTrack,
  source: EncodedAudioPacketSource,
  from: number,
  delay: number,
): AsyncGenerator<TrackFeed, void> {
  const meta = { decoderConfig: (await track.getDecoderConfig()) ?? undefined };
  const silent = await silentFrame(track);
  const packets = new EncodedPacketSink(track);
  const first = (await packets.getKeyPacket(soundStart(from - delay))) ?? (await packets.getFirstKeyPacket());
  if (first) {
    let isFirst = true;
    for await (const packet of packets.packets(first)) {
      const timestamp = packet.timestamp + delay;
      // Audio before zero is encoder padding and must not be heard
      if (packet.timestamp < 0 || timestamp < 0) {
        continue;
      }
      if (isFirst && silent) {
        // Without any sound before this, browsers don't play the video there, or play this too early
        const { duration } = packet;
        for (let count = Math.floor((timestamp - from) / duration + 0.01); count > 0; count--) {
          const quiet = packet.clone({ data: silent, timestamp: timestamp - count * duration });
          yield { timestamp: quiet.timestamp, bytes: quiet.byteLength, add: () => source.add(quiet, meta) };
        }
      }
      isFirst = false;
      const moved = packet.clone({ timestamp });
      yield { timestamp, bytes: packet.byteLength, add: () => source.add(moved, meta) };
    }
  }
  source.close();
}

async function* convertedAudioFeed(
  track: InputAudioTrack,
  source: AudioSampleSource,
  from: number,
  delay: number,
): AsyncGenerator<TrackFeed, void> {
  let isFirst = true;
  for await (const sample of new AudioSampleSink(track).samples(Math.max(0, soundStart(from - delay)))) {
    try {
      sample.setTimestamp(sample.timestamp + delay);
      if (isFirst && sample.timestamp > from) {
        yield* silence(source, sample, from);
      }
      isFirst = false;
      yield { timestamp: sample.timestamp, bytes: 0, add: () => source.add(sample) }; // Its size is negligible
    } finally {
      sample.close(); // Also reached when a restart drops the sample before it's used
    }
  }
  source.close();
}

/** Fills the time from `from` until `before`. Browsers wouldn't play the video there without any sound. */
async function* silence(source: AudioSampleSource, before: AudioSample, from: number): AsyncGenerator<TrackFeed, void> {
  const { sampleRate, numberOfChannels, timestamp: end } = before;
  for (let timestamp = from; timestamp < end; timestamp++) {
    const frames = Math.round(Math.min(1, end - timestamp) * sampleRate);
    if (frames > 0) {
      const data = new Float32Array(frames * numberOfChannels);
      const quiet = new AudioSample({ data, format: "f32", numberOfChannels, sampleRate, timestamp });
      try {
        yield { timestamp, bytes: 0, add: () => source.add(quiet) };
      } finally {
        quiet.close();
      }
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
