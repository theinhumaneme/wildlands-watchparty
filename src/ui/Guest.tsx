import { useEffect, useRef, useState } from "react";
import { cleanName } from "../../shared/entry";
import type { LinkSecrets } from "../crypto/keys";
import { joinRoom } from "../net/guest";
import type { GuestSession, Status } from "../net/status";
import { Chat } from "./Chat";
import { NameField, People, YourRole } from "./People";
import { Player, StatusLine } from "./Player";
import { AdvancedInfo } from "./AdvancedInfo";
import { useSession } from "./useSession";

export function Guest({ roomId, secrets }: { roomId: string; secrets: LinkSecrets }) {
  const video = useRef<HTMLVideoElement>(null);
  const { session, status, started, start } = useSession<GuestSession>();
  const [name, setName] = useState("");
  const cleaned = cleanName(name);

  return (
    <>
      {!started && (
        <form
          className="panel join"
          onSubmit={(event) => {
            event.preventDefault();
            if (cleaned) {
              void start((onStatus) => joinRoom(roomId, secrets, cleaned, video.current!, onStatus));
            }
          }}
        >
          <h2>You're invited to watch a film</h2>
          <p>Enter a name, and the host lets you in.</p>
          <div className="row">
            <NameField value={name} onChange={setName} />
            <button className="main" disabled={!cleaned}>
              Join
            </button>
          </div>
        </form>
      )}
      {(started || status.message) && <StatusLine status={status.message ? status : { message: entryText(status) }} />}
      {session && <AskAgain entry={status.entry} ask={session.askAgain} />}
      {session && status.members && (
        <YourRole name={status.members.find(({ id }) => id === status.you)?.name} isHost={false} />
      )}
      <div className="room">
        <Player video={video} status={status} session={session} />
        {session && status.members && (
          <div className="side panel">
            <People status={status} />
            <Chat status={status} say={session.say} isDisabled={status.isHostGone ?? false} />
          </div>
        )}
      </div>
      {session && <AdvancedInfo status={status} />}
    </>
  );
}

function entryText({ entry, film, isHostGone }: Status): string | undefined {
  if (isHostGone) {
    return "Waiting for the host to come back";
  }
  switch (entry?.at) {
    case undefined:
    case "waiting":
      return film ? undefined : "Waiting for the host to let you in";
    case "approved":
      return film ? undefined : "You're in. Loading the film.";
    case "denied":
      return "The host turned you away.";
    case "full":
      return "The room is full. Ask again when someone has left.";
    case "removed":
      return "The host removed you from the room.";
    case "replaced":
      return "You're watching in another tab.";
    case "ended":
      return "The host ended the room. To watch more, ask for a new link.";
    case "not-found":
      return "This room doesn't exist or has ended. Ask the host for a new link.";
  }
}

function AskAgain({ entry, ask }: { entry: Status["entry"]; ask: () => void }) {
  const retryAt = entry?.at === "denied" ? entry.retryAt : 0;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [retryAt]);

  switch (entry?.at) {
    case "denied": {
      const seconds = Math.ceil((retryAt - now) / 1000);
      return (
        <button className="ask" disabled={seconds > 0} onClick={ask}>
          {seconds > 0 ? `Ask again in ${seconds} s` : "Ask again"}
        </button>
      );
    }
    case "full":
    case "removed":
      return (
        <button className="ask" onClick={ask}>
          Ask again
        </button>
      );
    case "replaced":
      return (
        <button className="ask" onClick={ask}>
          Watch here instead
        </button>
      );
    default:
      return null;
  }
}
