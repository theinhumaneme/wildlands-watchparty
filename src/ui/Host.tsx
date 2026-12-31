import { useRef, useState } from "react";
import { cleanName } from "../../shared/entry";
import { hostRoom } from "../net/host";
import type { HostSession } from "../net/status";
import { NameField, People } from "./People";
import { Player, StatusLine } from "./Player";
import { useKeepOpen } from "./useKeepOpen";
import { useSession } from "./useSession";

export function Host() {
  const video = useRef<HTMLVideoElement>(null);
  const { session, status, started, start } = useSession<HostSession>();
  useKeepOpen(session !== undefined);
  const { requests = [] } = status;
  const [name, setName] = useState("");
  const cleaned = cleanName(name);

  return (
    <>
      {!started && (
        <form onSubmit={(event) => event.preventDefault()}>
          <NameField value={name} onChange={setName} />
          <label htmlFor="film">MP4 or MKV file</label>
          <input
            id="film"
            type="file"
            disabled={!cleaned}
            accept=".mp4,.mkv,.m4v,video/mp4,video/x-matroska"
            onChange={({ target }) => {
              const file = target.files?.[0];
              if (file) {
                void start((onStatus) => hostRoom(cleaned, file, video.current!, onStatus));
              }
            }}
          />
        </form>
      )}
      <StatusLine status={started && !session && !status.message ? { message: "Reading the file." } : status} />
      {session && <RoomLink link={session.link} />}
      <Player video={video} status={status} session={session}>
        <ul className="requests" aria-label="Requests to join" aria-live="polite">
          {requests.map(({ key, name }) => (
            <li key={key}>
              <span>
                <bdi>{name}</bdi> wants to join
              </span>
              <button onClick={() => session?.letIn(key)}>Let in</button>
              <button onClick={() => session?.turnAway(key)}>Turn away</button>
            </li>
          ))}
        </ul>
      </Player>
      {session && <People status={status} remove={session.remove} />}
    </>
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
