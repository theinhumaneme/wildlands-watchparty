import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { SKIP_MERGE, SKIP_STEP } from "../../shared/constants";
import type { Notice } from "../../shared/control";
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
  const { film, duration, wantPlaying = false, convertedAudio, isHostGone = false, notice } = status;
  const isReady = session !== undefined && duration !== undefined;

  return (
    <div hidden={!isReady}>
      <p className="title">{film?.name}</p>
      {convertedAudio && <p>Audio converted from {convertedAudio.toUpperCase()}. Video untouched.</p>}
      <div className="player" ref={frame}>
        <video ref={video} playsInline />
        <div className="over-film">
          {children}
          {session && !isHostGone && <Waiting status={status} keepPlaying={session.keepPlaying} />}
        </div>
        {isReady && (
          <Controls
            video={video.current!}
            frame={frame}
            duration={duration}
            wantPlaying={wantPlaying}
            isDisabled={isHostGone}
            session={session}
          />
        )}
      </div>
      <p className="notice" aria-live="polite">
        {notice && noticeText(notice)}
      </p>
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

function Waiting({ status, keepPlaying }: { status: Status; keepPlaying: () => void }) {
  const { wantPlaying, waitingFor = [], members = [] } = status;
  const names = members.filter(({ id }) => waitingFor.includes(id)).map(({ name }) => name);
  return (
    <div aria-live="polite">
      {wantPlaying && names.length > 0 && (
        <p className="card">
          <span>
            Waiting for <bdi>{names.join(", ")}</bdi>
          </span>
          <button onClick={keepPlaying}>Keep playing</button>
        </p>
      )}
    </div>
  );
}

function noticeText({ name, did, position = 0 }: Notice): string {
  switch (did) {
    case "play":
      return `${name} pressed play`;
    case "pause":
      return `${name} paused`;
    case "seek":
      return `${name} went to ${clockText(position)}`;
    case "keep-playing":
      return `${name} chose to keep playing`;
    case "film":
      return `${name} picked another film`;
  }
}

interface ControlsProps {
  video: HTMLVideoElement;
  frame: RefObject<HTMLDivElement | null>;
  duration: number;
  wantPlaying: boolean;
  isDisabled: boolean;
  session: Session;
}

function Controls({ video, frame, duration, wantPlaying, isDisabled, session }: ControlsProps) {
  const [time, setTime] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [skippingTo, setSkippingTo] = useState<number | null>(null);

  useEffect(() => {
    let pausedFor = 0;
    const timer = setInterval(() => {
      setTime(video.currentTime);
      // Loaded, wanted and still not playing: the browser wants a click first
      const isStuck = wantPlaying && video.paused && !video.ended && video.readyState > 2;
      pausedFor = isStuck ? pausedFor + 1 : 0;
      setBlocked(pausedFor > 3);
    }, 250);
    return () => clearInterval(timer);
  }, [video, wantPlaying]);

  // Several quick skips become one
  useEffect(() => {
    if (skippingTo !== null) {
      const timer = setTimeout(() => {
        session.act({ kind: "seek", position: skippingTo });
        setSkippingTo(null);
      }, SKIP_MERGE);
      return () => clearTimeout(timer);
    }
  }, [skippingTo, session]);

  const skip = (seconds: number) =>
    setSkippingTo((from) => Math.max(0, Math.min((from ?? video.currentTime) + seconds, duration)));
  const seek = (position: number) => session.act({ kind: "seek", position });
  const shown = dragging ?? skippingTo ?? time;
  const release = () => {
    if (dragging !== null) {
      seek(dragging);
      setDragging(null);
    }
  };

  return (
    <div className="controls">
      <button disabled={isDisabled} onClick={() => session.act({ kind: wantPlaying ? "pause" : "play" })}>
        {wantPlaying ? "Pause" : "Play"}
      </button>
      <button disabled={isDisabled} onClick={() => skip(-SKIP_STEP)}>
        Back {SKIP_STEP} s
      </button>
      <button disabled={isDisabled} onClick={() => skip(SKIP_STEP)}>
        Skip {SKIP_STEP} s
      </button>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={duration}
        step={0.1}
        value={shown}
        disabled={isDisabled}
        onChange={(event) => setDragging(Number(event.target.value))}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
      <span>
        {clockText(shown)} / {clockText(duration)}
      </span>
      {blocked && !isDisabled && <button onClick={session.resume}>Start watching</button>}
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

export function clockText(seconds: number): string {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}
