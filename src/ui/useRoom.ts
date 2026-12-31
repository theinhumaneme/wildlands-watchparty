import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { SavedRoom } from "../crypto/store";
import { errorText, type OnStatus, type RoomSession, type Status } from "../net/status";

/** Most of the app's size is for playing films, so it comes after the first page. */
const loadRooms = () => Promise.all([import("../net/host"), import("../net/guest")]);

/** Not every browser has it, and it's not for people who don't want things to move. */
const canChangeSoftly = () =>
  "startViewTransition" in document && !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Goes into a room as its host or a member, changes from one to the other, and leaves with the page. */
export function useRoom(video: RefObject<HTMLVideoElement | null>) {
  const [session, setSession] = useState<RoomSession>();
  const [status, setStatus] = useState<Status>({});
  const [started, setStarted] = useState(false);
  const opened = useRef<RoomSession>(undefined);
  const entries = useRef(0);
  const hasFilm = useRef(false);
  /** What came in while the scene is about to change, which has to wait for its turn. */
  const held = useRef<Partial<Status>[]>(undefined);

  useEffect(() => {
    const load = () => void loadRooms().catch(() => undefined); // Tried again when it's needed
    if (location.pathname !== "/") {
      return load();
    }
    // Many people only look at the first page
    addEventListener("focusin", load, { once: true });
    return () => removeEventListener("focusin", load);
  }, []);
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
      const onStatus: OnStatus = (change) => {
        if (!isCurrent()) {
          return;
        }
        if (held.current) {
          held.current.push(change);
          return;
        }
        const changes = [change];
        const apply = () => {
          if (isCurrent()) {
            held.current = undefined;
            setStatus((previous) => Object.assign({}, previous, ...changes) as Status);
          }
        };
        const hadFilm = hasFilm.current;
        if ("film" in change) {
          hasFilm.current = change.film !== undefined;
        }
        if (hasFilm.current === hadFilm || !canChangeSoftly()) {
          apply();
          return;
        }
        // Between the camp and the film: theme.css has the sheet grow into the screen
        held.current = changes;
        const reveal = document.startViewTransition(() => flushSync(apply));
        reveal.ready.catch(() => undefined); // Then it changes at once
        // Nothing that moves can be clicked meanwhile, so whoever tries doesn't have to wait
        const skip = () => reveal.skipTransition();
        addEventListener("pointerdown", skip);
        void reveal.finished.finally(() => removeEventListener("pointerdown", skip));
      };
      held.current = undefined;
      hasFilm.current = false;
      setStarted(true);
      setStatus(({ chat }) => ({ chat })); // What was said stays in view while the host changes
      try {
        const [{ hostRoom }, { joinRoom }] = await loadRooms();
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

  /** Back to where the name is asked for. */
  const leave = useCallback(() => {
    entries.current++; // Whatever still comes in is from a room we've left
    opened.current?.close();
    opened.current = undefined;
    setSession(undefined);
    setStatus({});
    setStarted(false);
  }, []);

  return { session, status, started, enter, leave };
}
