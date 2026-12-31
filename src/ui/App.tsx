import { useEffect } from "react";
import { ROOM_ID_PATTERN } from "../../shared/signaling";
import { parseFragment } from "../crypto/keys";
import { Guest } from "./Guest";
import { Host } from "./Host";

const roomId = /^\/r\/([^/]+)$/.exec(location.pathname)?.[1];
const secrets = parseFragment(location.hash);

export function App() {
  useEffect(() => {
    // Pasting a corrected link over a broken one changes only the part after the #, which doesn't load the page again
    const reload = () => location.reload();
    addEventListener("hashchange", reload);
    return () => removeEventListener("hashchange", reload);
  }, []);

  return (
    <main>
      <h1>Wildlands</h1>
      {roomId === undefined ? (
        <Host />
      ) : secrets && ROOM_ID_PATTERN.test(roomId) ? (
        <Guest roomId={roomId} secrets={secrets} />
      ) : (
        <p role="alert" className="panel">
          This link is incomplete. Ask the host to send the whole link again.
        </p>
      )}
    </main>
  );
}
