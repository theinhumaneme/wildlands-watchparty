import { useEffect, useState } from "react";
import { cleanName } from "../../shared/entry";
import { deleteRoom, lastRoom, type SavedRoom } from "../crypto/store";
import { newRoom } from "../net/rooms";
import { isPhoneOrTablet } from "../device";
import type { EnterRoom } from "../net/status";
import { Campfire } from "./Campfire";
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
    <>
      <div className="scenery dusk">
        <h2>Movie night, miles apart</h2>
        <p>
          Play a film from your computer for up to nine friends. They open a link, and you all see the same moment in
          its original quality.
        </p>
        <form
          className="name-bar"
          onSubmit={(event) => {
            event.preventDefault();
            if (cleaned) {
              void newRoom(cleaned).then(enter);
            }
          }}
        >
          <NameField value={name} onChange={setName} />
          <button className="main" disabled={!cleaned}>
            Create room
          </button>
        </form>
        {isPhoneOrTablet() && (
          <p className="from-phone">
            Films play from a computer. Open the room here, then make a friend who's at one the host.
          </p>
        )}
        {saved && (
          <section className="last-room" aria-label="Your last room">
            <button onClick={() => enter(saved)}>Go back in</button>
            <span>to your last room, or</span>
            <button onClick={() => forget(saved.roomId)}>forget it</button>
          </section>
        )}
        <Campfire />
      </div>
      <section className="tour" aria-labelledby="tour">
        <h2 id="tour" className="hidden-label">
          How it goes
        </h2>
        <picture>
          <source media="(max-width: 40rem)" srcSet="/room-phone.webp" width={780} height={1600} />
          <img
            src="/room.webp"
            width={1440}
            height={860}
            loading="lazy"
            alt="A film playing, with the people in the room and their chat"
          />
        </picture>
        <ol>
          <li>
            <h3>Send the link</h3>
            <p>Friends ask to join, and you let each one in.</p>
          </li>
          <li>
            <h3>Pick a film</h3>
            <p>Most MP4 and MKV files work. They play straight from your computer, without uploading them first.</p>
          </li>
          <li>
            <h3>Watch together</h3>
            <p>Anyone can pause. Everyone can pick their own subtitles and sound.</p>
          </li>
        </ol>
        {!isPhoneOrTablet() && (
          <p className="quiet">To play a film for everyone you need a computer. Chrome works best.</p>
        )}
      </section>
      <footer>
        <p>
          Built with love over the holidays by{" "}
          <a href="https://kalyanmudumby.com" target="_blank" rel="noopener">
            Kalyan Mudumby
          </a>
        </p>
        <a href="https://github.com/theinhumaneme/wildlands-watchparty" target="_blank" rel="noopener">
          See the code on GitHub
        </a>
      </footer>
    </>
  );
}
