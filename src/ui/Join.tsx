import { useEffect, useState } from "react";
import { cleanName } from "../../shared/entry";
import type { LinkSecrets } from "../crypto/keys";
import { rememberedRoom, roomFromLink } from "../net/rooms";
import { errorText, type EnterRoom } from "../net/status";
import { Campfire, Outside } from "./Campfire";
import { NameField } from "./People";

/** Where a room's link leads. */
export function Join({ roomId, secrets, enter }: { roomId: string; secrets: LinkSecrets; enter: EnterRoom }) {
  const [name, setName] = useState("");
  const [isBack, setIsBack] = useState(false);
  const [problem, setProblem] = useState<string>();
  const cleaned = cleanName(name);

  useEffect(() => {
    rememberedRoom(roomId, secrets).then(
      (saved) => {
        if (saved) {
          setName((typed) => typed || saved.name);
          setIsBack(saved.isIn);
        }
      },
      (error: unknown) => setProblem(errorText(error)),
    );
  }, [roomId, secrets]);

  if (problem) {
    return (
      <div className="stop">
        <p role="alert" className="panel">
          {problem}
        </p>
        <Outside />
      </div>
    );
  }
  return (
    <div className="scenery dusk invitation">
      <h2>{isBack ? "Welcome back" : "You're invited to a movie night"}</h2>
      <p>
        {isBack
          ? "You've been let in before, so you can go straight in."
          : "Enter your name, and the host lets you in."}
      </p>
      <form
        className="name-bar ticket"
        onSubmit={(event) => {
          event.preventDefault();
          if (cleaned) {
            void roomFromLink(roomId, secrets, cleaned).then(enter, (error: unknown) => setProblem(errorText(error)));
          }
        }}
      >
        <NameField value={name} onChange={setName} />
        <button className="main" disabled={!cleaned}>
          Join
        </button>
      </form>
      <Campfire />
    </div>
  );
}
