import { useEffect, useState } from "react";
import { cleanName } from "../../shared/entry";
import type { LinkSecrets } from "../crypto/keys";
import { savedRoom } from "../crypto/store";
import { roomFromLink } from "../net/rooms";
import type { EnterRoom } from "../net/status";
import { NameField } from "./People";

/** Where a room's link leads. */
export function Join({ roomId, secrets, enter }: { roomId: string; secrets: LinkSecrets; enter: EnterRoom }) {
  const [name, setName] = useState("");
  const [isBack, setIsBack] = useState(false);
  const cleaned = cleanName(name);

  useEffect(() => {
    savedRoom(roomId).then(
      (saved) => {
        if (saved) {
          setName((typed) => typed || saved.name);
          setIsBack(saved.isIn);
        }
      },
      (error: unknown) => console.warn("[join] could not look for a saved room", error),
    );
  }, [roomId]);

  return (
    <form
      className="panel join"
      onSubmit={(event) => {
        event.preventDefault();
        if (cleaned) {
          void roomFromLink(roomId, secrets, cleaned).then(enter);
        }
      }}
    >
      <h2>{isBack ? "Welcome back" : "You're invited to watch together"}</h2>
      <p>
        {isBack ? "You've been let in before, so you can go straight in." : "Enter a name, and the host lets you in."}
      </p>
      <div className="row">
        <NameField value={name} onChange={setName} />
        <button className="main" disabled={!cleaned}>
          Join
        </button>
      </div>
    </form>
  );
}
