import { useEffect, useRef, useState } from "react";
import type { SavedRoom } from "../crypto/store";
import { hostRoom } from "../net/host";
import type { HostSession, Status } from "../net/status";
import { Chat } from "./Chat";
import { FileField } from "./FileField";
import { People, YourRole } from "./People";
import { Player, StatusLine } from "./Player";
import { Start } from "./Start";
import { AdvancedInfo } from "./AdvancedInfo";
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
      <div className="stop">
        <p role="status" className="panel">
          {overText(over)}
        </p>
        <a className="button main" href="/">
          Start another room
        </a>
      </div>
    );
  }
  return (
    <>
      {!started && <Start video={video} open={open} />}
      <StatusLine status={started && !session && !status.message ? { message: "Reading the file." } : status} />
      {isOpen && <YourRole name={status.members?.[0]?.name} isHost />}
      <div className="room">
        <Player video={video} status={status} session={session} isHost>
          <ul aria-label="Requests to join" aria-live="polite">
            {requests.map(({ key, name }) => (
              <li key={key} className="card">
                <span>
                  <bdi>{name}</bdi> wants to join
                </span>
                <button className="main" onClick={() => session?.letIn(key)}>
                  Let in
                </button>
                <button onClick={() => session?.turnAway(key)}>Turn away</button>
              </li>
            ))}
          </ul>
        </Player>
        {isOpen && (
          <div className="side panel">
            <People status={status} remove={session.remove}>
              <CopyLink link={session.link} />
            </People>
            <Chat status={status} say={session.say} isDisabled={false} />
          </div>
        )}
      </div>
      {isOpen && (
        <>
          <AdvancedInfo status={status} />
          <section className="settings" aria-labelledby="settings">
            <h2 id="settings" className="hidden-label">
              Room
            </h2>
            <FileField accept=".srt,.vtt,.ass,.ssa" onPick={(file) => void session.addSubtitles(file)}>
              Add subtitles
            </FileField>
            <FileField onPick={(file) => void session.changeFilm(file)}>Change film</FileField>
            <EndRoom end={session.end} />
          </section>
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
      return "This room is now open in another tab. Go on there.";
    case "refused":
      return "The room server doesn't know this room any more. Start another one and send your friends the new link.";
  }
}

function EndRoom({ end }: { end: () => Promise<void> }) {
  const [isAsking, setIsAsking] = useState(false);
  return isAsking ? (
    <p className="card" role="group" aria-label="End the room">
      <span>End the room for everyone?</span>
      <button className="danger" onClick={() => void end()}>
        End it
      </button>
      <button autoFocus onClick={() => setIsAsking(false)}>
        Cancel
      </button>
    </p>
  ) : (
    <button className="danger" onClick={() => setIsAsking(true)}>
      End room
    </button>
  );
}

/** The link itself is long and nobody needs to read it, so it only shows if the browser won't copy it. */
function CopyLink({ link }: { link: string }) {
  const [state, setState] = useState<"ready" | "copied" | "refused">("ready");

  useEffect(() => {
    if (state === "copied") {
      const timer = setTimeout(() => setState("ready"), 2500);
      return () => clearTimeout(timer);
    }
  }, [state]);

  const copy = () =>
    navigator.clipboard.writeText(link).then(
      () => setState("copied"),
      () => setState("refused"),
    );
  return state === "refused" ? (
    <input
      aria-label="Link for your friends"
      readOnly
      autoFocus
      value={link}
      onFocus={({ target }) => target.select()}
    />
  ) : (
    <button className="main" onClick={() => void copy()}>
      <span aria-live="polite">{state === "copied" ? "Link copied" : "Copy invite link"}</span>
    </button>
  );
}
