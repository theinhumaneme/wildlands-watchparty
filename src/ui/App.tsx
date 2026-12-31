import { useEffect, useRef, useState } from "react";
import { SKIP_STEP } from "../../shared/constants";
import { hostRoom, joinRoom, type Session, type SessionStatus } from "../net/session";
import { randomId } from "../room/random";

const joiningRoom = /^\/r\/([^/]+)$/.exec(location.pathname)?.[1];

/** Milestone 1: the smallest page that proves the film path. The real screens come in milestone 5. */
export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<Session>(undefined);
  const [status, setStatus] = useState<SessionStatus | null>(null);
  const [link, setLink] = useState("");

  const update = (change: Partial<SessionStatus>) =>
    setStatus((previous) => ({ message: "", ...previous, error: false, ...change }));

  useEffect(() => () => session.current?.close(), []);

  const host = async (file: File) => {
    const roomId = randomId(16);
    update({ message: "Reading the file." });
    try {
      session.current = await hostRoom(roomId, file, video.current!, update);
      setLink(`${location.origin}/r/${roomId}`);
    } catch (error) {
      update({ message: error instanceof Error ? error.message : String(error), error: true });
    }
  };

  const join = (roomId: string) => {
    update({ message: "Joining." });
    session.current = joinRoom(roomId, video.current!, update);
  };

  return (
    <main>
      <h1>Watch Party</h1>
      {!status && joiningRoom && <button onClick={() => join(joiningRoom)}>Join</button>}
      {!status && !joiningRoom && (
        <label>
          Pick an MP4 or MKV file{" "}
          <input
            type="file"
            accept=".mp4,.mkv,.m4v,video/mp4,video/x-matroska"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void host(file);
              }
            }}
          />
        </label>
      )}
      {status && (
        <p role="status" className={status.error ? "error" : undefined}>
          {status.message}
        </p>
      )}
      {link && (
        <p>
          Link: <a href={link}>{link}</a>
        </p>
      )}
      <div hidden={!status?.duration}>
        {status?.film && <p>{status.film.name}</p>}
        {status?.convertedAudio && <p>Audio converted from {status.convertedAudio.toUpperCase()}. Video untouched.</p>}
      </div>
      <video ref={video} hidden={!status?.duration} playsInline />
      {status?.duration !== undefined && (
        <Controls
          video={video.current!}
          duration={status.duration}
          running={status.running ?? false}
          session={session}
        />
      )}
    </main>
  );
}

interface ControlsProps {
  video: HTMLVideoElement;
  duration: number;
  running: boolean;
  session: React.RefObject<Session | undefined>;
}

function Controls({ video, duration, running, session }: ControlsProps) {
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

  const seek = (position: number) => session.current?.act({ kind: "seek", position });
  const release = () => {
    if (dragging !== null) {
      seek(dragging);
      setDragging(null);
    }
  };

  return (
    <div className="controls">
      <button onClick={() => session.current?.act({ kind: running ? "pause" : "play" })}>
        {running ? "Pause" : "Play"}
      </button>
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
      {blocked && <button onClick={() => session.current?.resume()}>Start watching</button>}
    </div>
  );
}

function clockText(seconds: number): string {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}
