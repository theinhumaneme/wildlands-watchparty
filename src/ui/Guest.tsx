import { useEffect, useRef, useState } from "react";
import { cleanName } from "../../shared/entry";
import type { LinkSecrets } from "../crypto/keys";
import { joinRoom } from "../net/guest";
import type { GuestSession, Status } from "../net/status";
import { NameField, People } from "./People";
import { Player, StatusLine } from "./Player";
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
          onSubmit={(event) => {
            event.preventDefault();
            if (cleaned) {
              void start((onStatus) => joinRoom(roomId, secrets, cleaned, video.current!, onStatus));
            }
          }}
        >
          <NameField value={name} onChange={setName} />
          <button disabled={!cleaned}>Join</button>
        </form>
      )}
      {(started || status.message) && <StatusLine status={status.message ? status : { message: entryText(status) }} />}
      {session && <AskAgain entry={status.entry} ask={session.askAgain} />}
      <Player video={video} status={status} session={session} />
      <People status={status} />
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
      return film ? undefined : "You're in. Connecting to the host.";
    case "denied":
      return "The host turned you away.";
    case "full":
      return "The room is full. Ask again when someone has left.";
    case "removed":
      return "The host removed you from the room.";
    case "replaced":
      return "You're watching in another tab.";
    case "ended":
      return "The host ended the room.";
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
        <button disabled={seconds > 0} onClick={ask}>
          {seconds > 0 ? `Ask again in ${seconds} s` : "Ask again"}
        </button>
      );
    }
    case "full":
    case "removed":
      return <button onClick={ask}>Ask again</button>;
    case "replaced":
      return <button onClick={ask}>Watch here instead</button>;
    default:
      return null;
  }
}
