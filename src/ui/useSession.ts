import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, type OnStatus, type Session, type Status } from "../net/status";

/** Opens a room when asked, keeps what it reports, and closes it with the page. */
export function useSession<S extends Session>() {
  const [session, setSession] = useState<S>();
  const [status, setStatus] = useState<Status>({});
  const [started, setStarted] = useState(false);
  const opened = useRef<S>(undefined);

  useEffect(() => {
    const close = () => opened.current?.close();
    // Hanging up when the tab closes shows the others at once, instead of when the connection times out
    addEventListener("pagehide", close);
    return () => {
      removeEventListener("pagehide", close);
      close();
    };
  }, []);

  const start = useCallback(async (open: (onStatus: OnStatus) => Promise<S>) => {
    const onStatus: OnStatus = (change) => setStatus((previous) => ({ ...previous, ...change }));
    setStarted(true);
    setStatus({});
    try {
      opened.current = await open(onStatus);
      setSession(opened.current);
    } catch (error) {
      onStatus({ message: errorText(error), error: true });
      setStarted(false);
    }
  }, []);

  return { session, status, started, start };
}
