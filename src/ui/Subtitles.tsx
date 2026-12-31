import { useEffect, useRef, useState, type CSSProperties } from "react";
import { USUAL_TUNING, type Tuning } from "../../shared/tracks";
import type { SubtitleLines } from "../room/lines";

interface SubtitlesProps {
  video: HTMLVideoElement;
  lines: () => SubtitleLines;
  /** Null shows nothing. */
  track: number | null;
  tuning: Tuning;
}

/** Draws subtitles over the film, always as plain text. */
export function Subtitles({ video, lines, track, tuning }: SubtitlesProps) {
  const { subtitleDelay: delay, subtitleSize: size, subtitlePosition: position } = tuning;
  const [shown, setShown] = useState<string[]>([]);

  useEffect(() => {
    if (track === null) {
      setShown([]);
      return;
    }
    const update = () => {
      const now = lines().at(track, video.currentTime - delay);
      setShown((before) => (before.join("\0") === now.join("\0") ? before : now));
    };
    update();
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, [video, lines, track, delay]);

  useNativeSubtitles({ video, lines, track, tuning });

  return (
    <div className="subtitles" style={{ "--size": size / 100, "--position": `${position}%` } as CSSProperties}>
      {shown.map((text, index) => (
        <p key={index} dir="auto">
          {text}
        </p>
      ))}
    </div>
  );
}

/** iPhones play fullscreen video in Apple's own player, which shows only the video's own text tracks. */
function useNativeSubtitles({ video, lines, track, tuning }: SubtitlesProps): void {
  const { subtitleDelay: delay, subtitlePosition: position } = tuning;
  const native = useRef<TextTrack>(undefined);

  useEffect(() => {
    const clear = () => {
      for (const cue of [...(native.current?.cues ?? [])]) {
        native.current!.removeCue(cue);
      }
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    const show = () => {
      if (track === null) {
        return;
      }
      native.current ??= video.addTextTrack("subtitles", "Subtitles");
      native.current.mode = "showing";
      let count = 0;
      const fill = () => {
        const all = lines().of(track);
        for (const { start, end, text } of all.slice(count)) {
          if (end + delay > 0) {
            const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
            const cue = new VTTCue(Math.max(0, start + delay), end + delay, escaped);
            if (position !== USUAL_TUNING.subtitlePosition) {
              cue.snapToLines = false;
              cue.line = 100 - position;
              cue.lineAlign = position > 50 ? "start" : "end";
            }
            native.current!.addCue(cue);
          }
        }
        count = all.length;
      };
      fill();
      timer = setInterval(fill, 1000); // More may still be found
    };
    const hide = () => {
      clearInterval(timer);
      clear();
      if (native.current) {
        native.current.mode = "disabled";
      }
    };
    video.addEventListener("webkitbeginfullscreen", show);
    video.addEventListener("webkitendfullscreen", hide);
    return () => {
      hide();
      video.removeEventListener("webkitbeginfullscreen", show);
      video.removeEventListener("webkitendfullscreen", hide);
    };
  }, [video, lines, track, delay, position]);
}
