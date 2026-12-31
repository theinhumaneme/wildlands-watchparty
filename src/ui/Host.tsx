import { useEffect, useRef, useState } from "react";
import { cleanName } from "../../shared/entry";
import { deleteRoom, lastRoom, type SavedRoom } from "../crypto/store";
import { hostRoom } from "../net/host";
import type { HostSession, Status } from "../net/status";
import { NameField, People } from "./People";
import { clockText, Player, StatusLine } from "./Player";
import { useKeepOpen } from "./useKeepOpen";
import { useSession } from "./useSession";

export function Host() {
  const video = useRef<HTMLVideoElement>(null);
  const { session, status, started, start } = useSession<HostSession>();
  const { requests = [], over } = status;
  const isOpen = session !== undefined && over === undefined;
  useKeepOpen(isOpen);

  const open = (name: string, file: File, saved?: SavedRoom) =>
    void start((onStatus) => hostRoom(name, file, saved, video.current!, onStatus));

  if (over) {
    return (
      <>
        <p role="status">{overText(over)}</p>
        <a href="/">Start another room</a>
      </>
    );
  }
  return (
    <>
      {!started && <Start open={open} />}
      <StatusLine status={started && !session && !status.message ? { message: "Reading the file." } : status} />
      {isOpen && <RoomLink link={session.link} />}
      <Player video={video} status={status} session={session}>
        <ul aria-label="Requests to join" aria-live="polite">
          {requests.map(({ key, name }) => (
            <li key={key} className="card">
              <span>
                <bdi>{name}</bdi> wants to join
              </span>
              <button onClick={() => session?.letIn(key)}>Let in</button>
              <button onClick={() => session?.turnAway(key)}>Turn away</button>
            </li>
          ))}
        </ul>
      </Player>
      {isOpen && (
        <>
          <People status={status} remove={session.remove} />
          <FilmField label="Change film" onPick={(file) => void session.changeFilm(file)} />
          <EndRoom end={session.end} />
        </>
      )}
    </>
  );
}

function overText(over: NonNullable<Status["over"]>): string {
  switch (over) {
    case "ended":
      return "You ended the room.";
    case "replaced":
      return "This room is now open in another tab.";
    case "refused":
      return "The room server doesn't accept this room any more.";
  }
}

/** Starts a room, or carries on with the last one after a refresh. */
function Start({ open }: { open: (name: string, file: File, saved?: SavedRoom) => void }) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<SavedRoom>();
  const cleaned = cleanName(name);

  useEffect(() => {
    lastRoom().then(setSaved, (error: unknown) => console.warn("[host] could not look for a saved room", error));
  }, []);

  const forget = (roomId: string) => {
    setSaved(undefined);
    void deleteRoom(roomId);
  };

  return (
    <>
      {saved && (
        <section className="saved" aria-labelledby="saved">
          <h2 id="saved">Carry on with your last room</h2>
          <p>
            Pick <bdi>{saved.film.name}</bdi> again to go on from {clockText(saved.position)}. Your friends' link still
            works. A different film starts from the beginning.
          </p>
          <FilmField label="Pick the film again" onPick={(file) => open(saved.name, file, saved)} />
          <p>
            <button onClick={() => forget(saved.roomId)}>Forget this room</button>
          </p>
        </section>
      )}
      {saved && <h2>Or start a new room</h2>}
      <form onSubmit={(event) => event.preventDefault()}>
        <NameField value={name} onChange={setName} />
        <FilmField label="MP4 or MKV file" isDisabled={!cleaned} onPick={(file) => open(cleaned, file)} />
      </form>
    </>
  );
}

interface FilmFieldProps {
  label: string;
  isDisabled?: boolean;
  onPick: (file: File) => void;
}

function FilmField({ label, isDisabled = false, onPick }: FilmFieldProps) {
  return (
    <label>
      {label}{" "}
      <input
        type="file"
        disabled={isDisabled}
        accept=".mp4,.mkv,.m4v,video/mp4,video/x-matroska"
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file) {
            onPick(file);
            target.value = ""; // So that picking the same file again counts
          }
        }}
      />
    </label>
  );
}

function EndRoom({ end }: { end: () => Promise<void> }) {
  const [isAsking, setIsAsking] = useState(false);
  return isAsking ? (
    <p className="card" role="group" aria-label="End the room">
      <span>End the room for everyone?</span>
      <button onClick={() => void end()}>End it</button>
      <button autoFocus onClick={() => setIsAsking(false)}>
        Cancel
      </button>
    </p>
  ) : (
    <p>
      <button onClick={() => setIsAsking(true)}>End room</button>
    </p>
  );
}

function RoomLink({ link }: { link: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    input.current!.select();
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false); // The link is selected, ready to be copied by hand
    }
  };

  return (
    <div className="link">
      <label htmlFor="link">Link for your friends</label>
      <input id="link" ref={input} readOnly value={link} onFocus={({ target }) => target.select()} />
      <button onClick={() => void copy()}>{copied ? "Copied" : "Copy link"}</button>
    </div>
  );
}
