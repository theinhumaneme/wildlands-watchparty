import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { SKIP_STEP } from "../../shared/constants";
import type { Session, Status } from "../net/status";

interface PlayerProps {
  video: RefObject<HTMLVideoElement | null>;
  status: Status;
  session: Session | undefined;
  /** Shown over the film, also in fullscreen. */
  children?: ReactNode;
}

/** The film and its controls. It's hidden until there's a film, but the video element is there from the start. */
export function Player({ video, status, session, children }: PlayerProps) {
  const frame = useRef<HTMLDivElement>(null);
  const { film, duration, running = false, convertedAudio } = status;
  const isReady = session !== undefined && duration !== undefined;

  return (
    <div hidden={!isReady}>
      <p className="title">{film?.name}</p>
      {convertedAudio && <p>Audio converted from {convertedAudio.toUpperCase()}. Video untouched.</p>}
      <div className="player" ref={frame}>
        <video ref={video} playsInline />
        {children}
        {isReady && (
          <Controls video={video.current!} frame={frame} duration={duration} running={running} session={session} />
        )}
      </div>
    </div>
  );
}

export function StatusLine({ status: { message, error } }: { status: Status }) {
  return (
    <p role="status" className={error ? "error" : undefined}>
      {message}
    </p>
  );
}

interface ControlsProps {
  video: HTMLVideoElement;
  frame: RefObject<HTMLDivElement | null>;
  duration: number;
  running: boolean;
  session: Session;
}

function Controls({ video, frame, duration, running, session }: ControlsProps) {
  const [time, setTime] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const onTime = () => {
      setTime(video.currentTime);
      setBlocked(running && video.paused && !video.ended);
    };
    const timer = setInterval(onTime, 250);
    return () => clearInterval(timer);
  }, [video, running]);

  const seek = (position: number) => session.act({ kind: "seek", position });
  const release = () => {
    if (dragging !== null) {
      seek(dragging);
      setDragging(null);
    }
  };

  return (
    <div className="controls">
      <button onClick={() => session.act({ kind: running ? "pause" : "play" })}>{running ? "Pause" : "Play"}</button>
      <button onClick={() => seek(video.currentTime - SKIP_STEP)}>Back {SKIP_STEP} s</button>
      <button onClick={() => seek(video.currentTime + SKIP_STEP)}>Skip {SKIP_STEP} s</button>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={duration}
        step={0.1}
        value={dragging ?? time}
        onChange={(event) => setDragging(Number(event.target.value))}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
      <span>
        {clockText(dragging ?? time)} / {clockText(duration)}
      </span>
      {blocked && <button onClick={session.resume}>Start watching</button>}
      <button onClick={() => toggleFullscreen(frame.current!, video)}>Fullscreen</button>
    </div>
  );
}

function toggleFullscreen(frame: HTMLElement, video: HTMLVideoElement & { webkitEnterFullscreen?: () => void }): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
  } else if (frame.requestFullscreen) {
    void frame.requestFullscreen();
  } else {
    video.webkitEnterFullscreen?.(); // iPhones only allow it for the video itself
  }
}

function clockText(seconds: number): string {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}
