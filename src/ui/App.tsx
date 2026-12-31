import { useEffect, useRef } from "react";
import { ROOM_ID_PATTERN } from "../../shared/signaling";
import { parseFragment } from "../crypto/keys";
import { Outside } from "./Campfire";
import { Join } from "./Join";
import { StatusLine } from "./Player";
import { Room } from "./Room";
import { Start } from "./Start";
import { useRoom } from "./useRoom";

const roomId = /^\/r\/([^/]+)$/.exec(location.pathname)?.[1];
const secrets = parseFragment(location.hash);

export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const { session, status, started, enter, leave } = useRoom(video);

  useEffect(() => {
    // Pasting a corrected link over a broken one changes only the part after the #, which doesn't load the page again
    const reload = () => location.reload();
    addEventListener("hashchange", reload);
    return () => removeEventListener("hashchange", reload);
  }, []);

  if (roomId !== undefined && !(secrets && ROOM_ID_PATTERN.test(roomId))) {
    return (
      <main>
        <h1>Wildlands Watchparty</h1>
        <div className="stop">
          <p role="alert" className="panel">
            This link is incomplete. Ask whoever sent it to send the whole link again.
          </p>
          <a className="button main" href="/">
            Start your own room
          </a>
          <Outside />
        </div>
      </main>
    );
  }
  return (
    <main>
      <h1>Wildlands Watchparty</h1>
      {!started && <StatusLine status={status} />}
      {!started &&
        (roomId && secrets ? <Join roomId={roomId} secrets={secrets} enter={enter} /> : <Start enter={enter} />)}
      <Room video={video} session={session} status={status} started={started} leave={leave} />
    </main>
  );
}
