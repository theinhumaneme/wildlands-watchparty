import { useEffect, useState, type RefObject } from "react";
import { isPhoneOrTablet } from "../device";
import type { HostSession, RoomSession, Status } from "../net/status";
import { AdvancedInfo } from "./AdvancedInfo";
import { Campfire, Outside } from "./Campfire";
import { Chat } from "./Chat";
import { Confirm } from "./Confirm";
import { FileField } from "./FileField";
import { People, YourRole } from "./People";
import { PickFilm } from "./PickFilm";
import { Player, StatusLine } from "./Player";
import { useKeepOpen } from "./useKeepOpen";

interface RoomProps {
  video: RefObject<HTMLVideoElement | null>;
  session: RoomSession | undefined;
  status: Status;
  started: boolean;
}

/** The room as its host and its members see it. There can be a film or not, and the host can change at any time. */
export function Room({ video, session, status, started }: RoomProps) {
  const { members, you, film, over, isHostGone = false } = status;
  const host = session?.isHost ? session : undefined;
  const isIn = session !== undefined && members !== undefined && !over;
  useKeepOpen(host !== undefined && isIn && film !== undefined);

  if (over) {
    return (
      <div className="stop">
        <p role="status" className="panel">
          {over === "ended" ? "You ended the room." : "This room is now open in another tab. Go on there."}
        </p>
        <a className="button main" href="/">
          Start another room
        </a>
        <Outside />
      </div>
    );
  }
  const requests = isIn && host && <Requests status={status} host={host} />;
  return (
    <>
      {started && !members && !film && <Outside />}
      {started && <StatusLine status={status.message ? status : { message: entryText(status) }} />}
      {session?.isHost === false && <AskAgain entry={status.entry} ask={session.askAgain} />}
      {isIn && <YourRole name={members.find(({ id }) => id === you)?.name} isHost={host !== undefined} />}
      <div className="room">
        <Player video={video} status={status} session={session} isHost={host !== undefined}>
          {film && requests}
        </Player>
        {isIn && !film && (
          <section className="stage" aria-label="Film">
            {requests}
            <div className="sheet">
              <svg className="rope" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
                <path d="M1 1.5L-200-8M99 1.5L300-8" />
              </svg>
              <div className="cloth">
                <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
                  <linearGradient id="cloth" x2="0" y2="1">
                    <stop stopColor="#e3c3a3" />
                    <stop offset=".55" stopColor="#f5dfbd" />
                    <stop offset="1" stopColor="#ffebc6" />
                  </linearGradient>
                  <path
                    className="fabric"
                    d="M0 0Q50 5 100 0Q98.6 30 100 59Q91 60.6 82 59.2T63 59.6T44 59.1T22 59.8T0 59Q1.4 30 0 0Z"
                  />
                  <path className="folds" d="M2 2Q8 20 4 46M98 2Q92 20 96 46M9 1.6Q12 12 10 24M91 1.6Q88 12 90 24" />
                </svg>
                {host && isPhoneOrTablet() ? (
                  <>
                    <p className="sign">Who's bringing the film?</p>
                    <p>
                      Films play from a computer. Invite someone who's on one, and make them the host. Until then, you
                      can chat and let people in from here.
                    </p>
                    <CopyLink link={host.link} />
                  </>
                ) : host ? (
                  <PickFilm lastFilm={status.lastFilm} onPick={host.pickFilm} />
                ) : (
                  <>
                    <p className="sign">
                      <bdi>{members[0]?.name}</bdi> hasn't picked a film yet.
                    </p>
                    <p>Good time to get the popcorn.</p>
                  </>
                )}
              </div>
            </div>
            <Campfire people={members.length} />
          </section>
        )}
        {session && (members || status.chat) && (
          <div className="side panel">
            <People status={status} host={host}>
              {host && (film || !isPhoneOrTablet()) && <CopyLink link={host.link} />}
            </People>
            <Chat status={status} say={session.say} isDisabled={isHostGone || !members} />
          </div>
        )}
      </div>
      {isIn && <AdvancedInfo status={status} share={session.isHost ? undefined : session.share} />}
      {isIn && host && (
        <section className="settings" aria-labelledby="settings">
          <h2 id="settings" className="hidden-label">
            Room
          </h2>
          {film && (
            <FileField accept=".srt,.vtt,.ass,.ssa" onPick={host.addSubtitles}>
              Add subtitles
            </FileField>
          )}
          {film && !isPhoneOrTablet() && <FileField onPick={host.pickFilm}>Change film</FileField>}
          <Confirm className="danger" question="End the room for everyone?" yes="End it" onYes={() => void host.end()}>
            End room
          </Confirm>
        </section>
      )}
    </>
  );
}

function Requests({ status: { requests = [] }, host }: { status: Status; host: HostSession }) {
  return (
    <ul className="requests" aria-label="Requests to join" aria-live="polite">
      {requests.map(({ key, name }) => (
        <li key={key} className="card">
          <span>
            <bdi>{name}</bdi> wants to join
          </span>
          <button className="main" onClick={() => host.letIn(key)}>
            Let in
          </button>
          <button onClick={() => host.turnAway(key)}>Turn away</button>
        </li>
      ))}
    </ul>
  );
}

function entryText({ entry, isHostGone }: Status): string | undefined {
  if (isHostGone) {
    return "Waiting for the host to come back";
  }
  switch (entry?.at) {
    case undefined:
    case "approved":
      return undefined;
    case "waiting":
      return "Waiting for the host to let you in";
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
