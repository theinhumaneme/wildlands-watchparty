import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { SavedRoom } from "../crypto/store";
import { joinRoom } from "../net/guest";
import { hostRoom } from "../net/host";
import { errorText, type OnStatus, type RoomSession, type Status } from "../net/status";

/** Goes into a room as its host or a member, changes from one to the other, and leaves with the page. */
export function useRoom(video: RefObject<HTMLVideoElement | null>) {
  const [session, setSession] = useState<RoomSession>();
  const [status, setStatus] = useState<Status>({});
  const [started, setStarted] = useState(false);
  const opened = useRef<RoomSession>(undefined);
  const entries = useRef(0);

  useEffect(() => {
    const close = () => opened.current?.close();
    // Hanging up when the tab closes shows the others at once, instead of when the connection times out
    addEventListener("pagehide", close);
    return () => {
      removeEventListener("pagehide", close);
      close();
    };
  }, []);

  const enter = useCallback(
    async (room: SavedRoom) => {
      const entry = ++entries.current;
      const isCurrent = () => entry === entries.current;
      const onStatus: OnStatus = (change) => isCurrent() && setStatus((previous) => ({ ...previous, ...change }));
      setStarted(true);
      setStatus(({ chat }) => ({ chat })); // What was said stays in view while the host changes
      try {
        const open = room.isHost ? hostRoom : joinRoom;
        const next = await open(room, video.current!, onStatus, (changed) => isCurrent() && void enter(changed));
        opened.current = next;
        setSession(next);
      } catch (error) {
        onStatus({ message: errorText(error), error: true });
        setStarted(false);
      }
    },
    [video],
  );

  return { session, status, started, enter };
}
