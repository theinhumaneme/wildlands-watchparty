import { useEffect, useState } from "react";
import { cleanName } from "../../shared/entry";
import { deleteRoom, lastRoom, type SavedRoom } from "../crypto/store";
import { newRoom } from "../net/rooms";
import type { EnterRoom } from "../net/status";
import { NameField } from "./People";

/** Opens a new room, or goes back to the last one. */
export function Start({ enter }: { enter: EnterRoom }) {
  const [saved, setSaved] = useState<SavedRoom>();
  const [name, setName] = useState("");
  const cleaned = cleanName(name);

  useEffect(() => {
    lastRoom().then(setSaved, (error: unknown) => console.warn("[start] could not look for a saved room", error));
  }, []);

  const forget = (roomId: string) => {
    setSaved(undefined);
    void deleteRoom(roomId);
  };
  return (
    <div className="welcome">
      <header>
        <h2>Watch together, wherever you are</h2>
        <p>Open a room for up to five, then play films from your computer in their original quality.</p>
      </header>
      <div className="panels">
        {saved && (
          <section className="panel" aria-labelledby="saved">
            <h2 id="saved">Carry on with your last room</h2>
            <p>The chat is still there, and the link still works.</p>
            <div className="row">
              <button className="main" onClick={() => enter(saved)}>
                Go back in
              </button>
              <button className="plain" onClick={() => forget(saved.roomId)}>
                Forget this room
              </button>
            </div>
          </section>
        )}
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (cleaned) {
              void newRoom(cleaned).then(enter);
            }
          }}
        >
          <h2>Open a new room</h2>
          <p>Invite your friends first, and pick a film when you're ready.</p>
          <div className="row">
            <NameField value={name} onChange={setName} />
            <button className="main" disabled={!cleaned}>
              Create room
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
