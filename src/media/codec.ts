import { mediaSourceType } from "./player";

/** Kinds of video that browsers may or may not play, each with a clip in `public/codec` made by a script. */
const CLIPS = {
  h264: { name: "H.264", mime: 'video/mp4; codecs="avc1.64000C"' },
  hevc: { name: "HEVC", mime: 'video/mp4; codecs="hvc1.1.6.L60.90"' },
  hevc10: { name: "10-bit HEVC", mime: 'video/mp4; codecs="hvc1.2.4.L60.90"' },
};
export type VideoKind = keyof typeof CLIPS;

const TIME_LIMIT = 4000;
const results = new Map<VideoKind, Promise<boolean>>();

/** Which kind a codec string such as "hvc1.2.4.L120.90" is. */
export const videoKind = (codec: string): VideoKind =>
  /^avc/.test(codec) ? "h264" : /^(hvc1|hev1)\.[A-C]?2\./.test(codec) ? "hevc10" : "hevc";

/**
 * Plays a short clip to find out whether this kind of video works here, because browsers' own answer can be wrong.
 * Throws an error that says what to do if it doesn't.
 */
export async function testVideo(kind: VideoKind): Promise<void> {
  if (document.hidden) {
    return; // Browsers don't draw video in a hidden tab, so this would fail for no reason
  }
  const result = results.get(kind) ?? play(kind).catch(() => false);
  results.set(kind, result);
  if (!(await result)) {
    results.delete(kind); // It may work next time, for example after installing something
    throw new Error(cannotPlay(CLIPS[kind].name));
  }
}

export function cannotPlay(format: string): string {
  const isWindows = navigator.userAgent.includes("Windows");
  const extension = isWindows ? ", or install Microsoft's HEVC Video Extensions and restart the browser" : "";
  return `This browser can't play this film's video (${format}). Open this page in the latest Chrome${extension}.`;
}

async function play(kind: VideoKind): Promise<boolean> {
  const { mime } = CLIPS[kind];
  const Source = mediaSourceType();
  if (!Source?.isTypeSupported(mime)) {
    return false;
  }
  const clip = await (await fetch(`/codec/${kind}.mp4`)).arrayBuffer();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.disableRemotePlayback = true;
  video.className = "codec-test";
  video.setAttribute("aria-hidden", "true");
  document.body.append(video);
  const source = new Source();
  const url = URL.createObjectURL(source);
  try {
    return await new Promise<boolean>((resolve, reject) => {
      setTimeout(() => resolve(false), TIME_LIMIT);
      video.onerror = () => resolve(false);
      source.onsourceopen = () => {
        const buffer = source.addSourceBuffer(mime);
        buffer.onupdateend = () => source.readyState === "open" && source.endOfStream();
        buffer.appendBuffer(clip);
        // Some Safaris start nothing by themselves, not even a silent clip. That says nothing about the kind of video.
        video.play().catch((error: Error) => (error.name === "NotAllowedError" ? resolve(true) : reject(error)));
      };
      const onFrame: VideoFrameRequestCallback = (_now, { mediaTime }) =>
        mediaTime > 0.1 ? resolve(true) : video.requestVideoFrameCallback(onFrame);
      video.requestVideoFrameCallback(onFrame);
      video.src = url;
    });
  } finally {
    video.remove();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
