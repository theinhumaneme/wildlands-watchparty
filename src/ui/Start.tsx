import { useEffect, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { cleanName } from "../../shared/entry";
import { deleteRoom, lastRoom, type SavedRoom } from "../crypto/store";
import { checkFilm, type FilmReport } from "../media/check";
import { errorText } from "../net/status";
import { FileField } from "./FileField";
import { Icon } from "./Icon";
import { NameField } from "./People";
import { clockText } from "./Player";

interface StartProps {
  video: RefObject<HTMLVideoElement | null>;
  open: (name: string, file: File, saved?: SavedRoom) => void;
}

/** iPads say they are Macs, but Macs have no touchscreen. */
const isPhoneOrTablet = () =>
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** Starts a room, or carries on with the last one after a refresh. */
export function Start({ video, open }: StartProps) {
  const [saved, setSaved] = useState<SavedRoom>();

  useEffect(() => {
    lastRoom().then(setSaved, (error: unknown) => console.warn("[host] could not look for a saved room", error));
  }, []);

  if (isPhoneOrTablet()) {
    return (
      <Welcome>
        <p className="panel">
          Starting a room needs a computer. To watch on this device, open the link that the host sends you.
        </p>
      </Welcome>
    );
  }
  const forget = (roomId: string) => {
    setSaved(undefined);
    void deleteRoom(roomId);
  };
  return (
    <Welcome>
      {saved && (
        <section className="panel" aria-labelledby="saved">
          <h2 id="saved">Carry on with your last room</h2>
          <p>
            Pick <bdi>{saved.film.name}</bdi> again to go on from {clockText(saved.position)}. Your friends' link still
            works. A different film starts from the beginning.
          </p>
          <div className="row">
            <FileField className="button main" onPick={(file) => open(saved.name, file, saved)}>
              Pick the film again
            </FileField>
            <button className="plain" onClick={() => forget(saved.roomId)}>
              Forget this room
            </button>
          </div>
        </section>
      )}
      <NewRoom video={video} open={open} />
    </Welcome>
  );
}

function Welcome({ children }: { children: ReactNode }) {
  return (
    <div className="welcome">
      <header>
        <h2>Watch a film together, wherever you are</h2>
        <p>Play one from your computer for up to four friends, in its original quality.</p>
      </header>
      <div className="panels">{children}</div>
    </div>
  );
}

type Check = { file: File; report?: FilmReport; problem?: string };

function NewRoom({ video, open }: StartProps) {
  const [name, setName] = useState("");
  const [check, setCheck] = useState<Check>();
  const [isOver, setIsOver] = useState(false);
  const cleaned = cleanName(name);

  const pick = (file: File) => {
    const isStill = (change: Partial<Check>) =>
      setCheck((current) => (current?.file === file ? { ...current, ...change } : current));
    setCheck({ file });
    checkFilm(file, video.current!).then(
      (report) => isStill({ report }),
      (error: unknown) => isStill({ problem: errorText(error) }),
    );
  };
  const onDrag = (event: DragEvent) => {
    event.preventDefault(); // Otherwise the browser opens the file
    setIsOver(event.type === "dragover");
  };

  return (
    <form
      className={isOver ? "panel start over" : "panel start"}
      onDragOver={onDrag}
      onDragLeave={onDrag}
      onDrop={(event) => {
        onDrag(event);
        const [file] = event.dataTransfer.files;
        if (file) {
          pick(file);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (check?.report && cleaned) {
          open(cleaned, check.file);
        }
      }}
    >
      <FileField className="drop" onPick={pick}>
        <Icon name="film" />
        <strong>{check ? "Choose another film" : "Choose a film"}</strong>
        <span>or drop it here. MP4 or MKV file.</span>
      </FileField>
      <div aria-live="polite">
        {check && !check.report && !check.problem && <p>Checking {check.file.name}.</p>}
        {check?.problem && (
          <p className="error">
            {check.file.name} can't be used. {check.problem}
          </p>
        )}
        {check?.report && <Report name={check.file.name} report={check.report} />}
      </div>
      <div className="row">
        <NameField value={name} onChange={setName} />
        <button className="main" disabled={!check?.report || !cleaned}>
          Create room
        </button>
      </div>
    </form>
  );
}

function Report({ name, report }: { name: string; report: FilmReport }) {
  const { video, duration, bitrate, audio, subtitles, friends } = report;
  return (
    <section aria-labelledby="report">
      <h2 id="report">{name}</h2>
      <dl>
        <dt>Length</dt>
        <dd>{clockText(duration)}</dd>
        <dt>Video</dt>
        <dd>
          {video}, {(bitrate / 1e6).toFixed(1)} Mbps
        </dd>
        <dt>Audio</dt>
        <dd>{audio.join(", ") || "None"}</dd>
        <dt>Subtitles</dt>
        <dd>
          {subtitles.length === 0
            ? "None inside. You can add a file later."
            : subtitles.map(({ label, isSupported }) => (isSupported ? label : `${label} – not supported`)).join(", ")}
        </dd>
        <dt>Suits</dt>
        <dd>{friends === 1 ? "1 friend" : `${friends} friends`}, with an upload speed of 50 Mbps</dd>
      </dl>
      {friends === 0 && (
        <p className="error">
          This film is so large that most connections can't send it fast enough. You can try, but expect it to stop and
          load.
        </p>
      )}
    </section>
  );
}
