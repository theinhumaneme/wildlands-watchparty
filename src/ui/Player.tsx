import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { SKIP_MERGE, SKIP_STEP } from "../../shared/constants";
import type { Notice } from "../../shared/control";
import { chosen, tuned, USUAL_TUNING } from "../../shared/tracks";
import type { Session, Status } from "../net/status";
import { Glow } from "./Glow";
import { Icon } from "./Icon";
import { Subtitles } from "./Subtitles";
import { TrackChoice } from "./TrackChoice";

interface PlayerProps {
  video: RefObject<HTMLVideoElement | null>;
  status: Status;
  session: Session | undefined;
  isHost?: boolean;
  /** Shown over the film, also in fullscreen, or below it where the film is small. */
  children?: ReactNode;
}

/** The film and its controls. It's hidden until there's a film, but the video element is there from the start. */
export function Player({ video, status, session, isHost = false, children }: PlayerProps) {
  const frame = useRef<HTMLDivElement>(null);
  const { duration, wantPlaying = false, isHostGone = false, notice, subtitleChoice = "host" } = status;
  const isReady = session !== undefined && duration !== undefined;
  const { isIdle, ...activity } = useIdle();
  const isFullscreen = useFullscreen();
  const tracksId = useId();

  return (
    <div className="player-area" hidden={!isReady}>
      <div className={isIdle && (wantPlaying || isFullscreen) ? "player idle" : "player"} ref={frame} {...activity}>
        {isReady && <Glow video={video.current!} />}
        <div className="picture">
          <div className="screen" onDoubleClick={() => toggleFullscreen(frame.current!, video.current!)}>
            <video ref={video} playsInline />
            {isReady && (
              <Subtitles
                video={video.current!}
                lines={session.lines}
                track={chosen(subtitleChoice, status.tracks?.hostSubtitles ?? null)}
                tuning={tuned(status.ownTuning ?? {}, status.tracks?.hostTuning ?? USUAL_TUNING)}
              />
            )}
          </div>
          <div className="over-film">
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
              tracksButton={
                isFullscreen && (
                  <button className="icon-button tracks-button" popoverTarget={tracksId}>
                    <Icon name="settings" />
                    <span className="tip">Audio and subtitles</span>
                  </button>
                )
              }
            />
          )}
        </div>
        {children}
        {isReady && (
          // In fullscreen there's only the film, and these open from a button
          <div id={tracksId} className="tracks" popover={isFullscreen ? "auto" : undefined}>
            <TrackChoice status={status} session={session} isHost={isHost} />
          </div>
        )}
      </div>
      <p className="notice" aria-live="polite">
        {notice && noticeText(notice)}
      </p>
    </div>
  );
}

function useFullscreen(): boolean {
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return isFullscreen;
}

const IDLE_AFTER = 3000;

/** Whether someone has left the player alone for a while, so that its controls can go. */
function useIdle() {
  const [isIdle, setIsIdle] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isOnlyWaking = useRef(false);

  const wake = () => {
    setIsIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIsIdle(true), IDLE_AFTER);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(timer.current);
  }, []);

  return {
    isIdle,
    onPointerMove: wake,
    onKeyDown: wake,
    onFocus: wake,
    onPointerDownCapture: ({ pointerType, currentTarget }: PointerEvent<HTMLElement>) => {
      const controls = currentTarget.querySelector(".controls");
      const areHidden = controls !== null && Number(getComputedStyle(controls).opacity) < 0.5;
      isOnlyWaking.current = pointerType === "touch" && areHidden;
      wake();
    },
    // A first tap brings the controls back, and mustn't press one that couldn't be seen
    onClickCapture: (event: MouseEvent) => {
      if (isOnlyWaking.current) {
        isOnlyWaking.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}

export function StatusLine({ status: { message, error }, isWaiting }: { status: Status; isWaiting?: boolean }) {
  return (
    <p role="status" className={error ? "status error" : isWaiting ? "status waiting" : "status"}>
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
      return `${name} picked a film`;
  }
}

/** Whether a key is meant for the page, and not for typing or for a control that needs it. */
const isForPage = ({ target, key, ctrlKey, metaKey, altKey }: KeyboardEvent): boolean => {
  const typing = "input:not([type=range]), select, textarea";
  const usesKey =
    key === " " ? `${typing}, button, summary, a` : key.startsWith("Arrow") ? `${typing}, input, [role=log]` : typing;
  return !ctrlKey && !metaKey && !altKey && !(target as HTMLElement).closest?.(usesKey);
};

/** How long the bar waits for the film, in milliseconds. */
const AIM_LIMIT = 5000;

interface ControlsProps {
  video: HTMLVideoElement;
  frame: RefObject<HTMLDivElement | null>;
  duration: number;
  wantPlaying: boolean;
  isDisabled: boolean;
  session: Session;
  tracksButton: ReactNode;
}

function Controls({ video, frame, duration, wantPlaying, isDisabled, session, tracksButton }: ControlsProps) {
  const [time, setTime] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  /** Where the bar was put, until the film is there too. Otherwise the bar would jump back for a moment. */
  const [aim, setAim] = useState<{ position: number; isSent: boolean } | null>(null);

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

  const seek = (position: number) => {
    session.act({ kind: "seek", position });
    setAim({ position, isSent: true });
  };
  const onSkipped = useEffectEvent(seek);

  // The film gets there a little later, because the host decides and it may have to load
  useEffect(() => {
    if (!aim) {
      return;
    }
    if (!aim.isSent) {
      // Several quick skips become one
      const timer = setTimeout(() => onSkipped(aim.position), SKIP_MERGE);
      return () => clearTimeout(timer);
    }
    const giveUpAt = performance.now() + AIM_LIMIT;
    const timer = setInterval(() => {
      const past = video.currentTime - aim.position;
      if ((past > -0.3 && past < 1.5) || performance.now() > giveUpAt) {
        setTime(video.currentTime);
        setAim(null);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [aim, video]);

  const skip = (seconds: number) =>
    setAim((from) => {
      const position = (from?.position ?? video.currentTime) + seconds;
      return { position: Math.max(0, Math.min(position, duration)), isSent: false };
    });
  const togglePlay = () => session.act({ kind: wantPlaying ? "pause" : "play" });
  const toggleMute = () => {
    video.muted = !video.muted;
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isForPage(event) || event.repeat) {
      return;
    }
    const actions: Record<string, () => void> = {
      f: () => toggleFullscreen(frame.current!, video),
      m: toggleMute,
      ...(!isDisabled && {
        " ": togglePlay,
        ArrowLeft: () => skip(-SKIP_STEP),
        ArrowRight: () => skip(SKIP_STEP),
      }),
    };
    const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (action) {
      event.preventDefault(); // The space bar would also scroll
      action();
    }
  });
  useEffect(() => {
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const shown = dragging ?? aim?.position ?? time;
  const release = () => {
    if (dragging !== null) {
      seek(dragging);
      setDragging(null);
    }
  };
  // The pointer may be anywhere by the time it lets go of the bar
  const onRelease = useEffectEvent(release);
  const isDragging = dragging !== null;
  useEffect(() => {
    if (isDragging) {
      const stop = new AbortController();
      addEventListener("pointerup", () => onRelease(), stop);
      addEventListener("pointercancel", () => onRelease(), stop);
      return () => stop.abort();
    }
  }, [isDragging]);

  return (
    <>
      {blocked && !isDisabled && (
        <button className="main begin" onClick={session.resume}>
          <Icon name="play" /> Start watching
        </button>
      )}
      <div className="controls">
        <input
          type="range"
          aria-label="Position"
          aria-valuetext={`${clockText(shown)} of ${clockText(duration)}`}
          style={fill(shown / duration)}
          min={0}
          max={duration}
          step={0.1}
          value={shown}
          disabled={isDisabled}
          onChange={(event) => setDragging(Number(event.target.value))}
          onKeyDown={(event) => {
            // Its own steps are a tenth of a second, far too small for a key
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              skip(event.key === "ArrowLeft" ? -SKIP_STEP : SKIP_STEP);
            }
          }}
          onKeyUp={release}
          onBlur={release}
        />
        <div className="buttons">
          <IconButton icon={wantPlaying ? "pause" : "play"} isDisabled={isDisabled} onClick={togglePlay}>
            {wantPlaying ? "Pause" : "Play"}
          </IconButton>
          <IconButton icon="back" isDisabled={isDisabled} onClick={() => skip(-SKIP_STEP)}>
            Back {SKIP_STEP} s
          </IconButton>
          <IconButton icon="skip" isDisabled={isDisabled} onClick={() => skip(SKIP_STEP)}>
            Skip {SKIP_STEP} s
          </IconButton>
          <span className="time">
            {clockText(shown)} <span>/ {clockText(duration)}</span>
          </span>
          <Volume video={video} toggleMute={toggleMute} />
          {tracksButton}
          <IconButton icon="fullscreen" onClick={() => toggleFullscreen(frame.current!, video)}>
            Fullscreen
          </IconButton>
        </div>
      </div>
    </>
  );
}

/** How far along a slider is, for its color. */
const fill = (part: number) => ({ "--fill": `${part * 100}%` }) as CSSProperties;

interface IconButtonProps {
  icon: ComponentProps<typeof Icon>["name"];
  isDisabled?: boolean;
  isPressed?: boolean;
  onClick: () => void;
  /** Its name, for screen readers and when pointed at. */
  children: ReactNode;
}

function IconButton({ icon, isDisabled, isPressed, onClick, children }: IconButtonProps) {
  return (
    <button className="icon-button" disabled={isDisabled} aria-pressed={isPressed} onClick={onClick}>
      <Icon name={icon} />
      <span className="tip">{children}</span>
    </button>
  );
}

function Volume({ video, toggleMute }: { video: HTMLVideoElement; toggleMute: () => void }) {
  const [{ volume, isMuted }, setSound] = useState({
    volume: video.volume,
    isMuted: video.muted,
  });

  useEffect(() => {
    const update = () => setSound({ volume: video.volume, isMuted: video.muted });
    video.addEventListener("volumechange", update);
    return () => video.removeEventListener("volumechange", update);
  }, [video]);

  return (
    <span className="volume">
      <IconButton icon={isMuted ? "muted" : "sound"} isPressed={isMuted} onClick={toggleMute}>
        Mute
      </IconButton>
      <input
        type="range"
        aria-label="Volume"
        style={fill(isMuted ? 0 : volume)}
        min={0}
        max={1}
        step={0.05}
        value={isMuted ? 0 : volume}
        onChange={({ target }) => {
          video.volume = target.valueAsNumber;
          video.muted = false;
        }}
      />
    </span>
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
