import { useEffect } from "react";

/** While a room is open, asks before the tab closes and keeps the screen on. */
export function useKeepOpen(isOpen: boolean): void {
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    // The browser drops the lock whenever the tab is hidden
    const keepScreenOn = () => {
      if (document.visibilityState === "visible") {
        navigator.wakeLock?.request("screen").then(
          (granted) => {
            void lock?.release();
            lock = granted;
            if (closed) {
              void granted.release();
            }
          },
          () => undefined, // Refused, for example to save battery. The film still plays.
        );
      }
    };
    let lock: WakeLockSentinel | undefined;
    let closed = false;
    keepScreenOn();
    addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", keepScreenOn);
    return () => {
      closed = true;
      void lock?.release();
      removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", keepScreenOn);
    };
  }, [isOpen]);
}
