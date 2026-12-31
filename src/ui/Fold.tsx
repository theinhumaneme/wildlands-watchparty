import { useState, useSyncExternalStore, type ReactNode } from "react";

/** Where the people and the chat are next to the film instead of below it, as in theme.css. */
const wide = matchMedia("(min-width: 80rem), (min-width: 64rem) and (min-aspect-ratio: 7/4)");
const onWide = (update: () => void) => {
  wide.addEventListener("change", update);
  return () => wide.removeEventListener("change", update);
};

/** A part of the room that can be folded away, on screens where it takes space from the rest. */
export function useFold() {
  const isWide = useSyncExternalStore(onWide, () => wide.matches);
  const [isFolded, setIsFolded] = useState(false);
  return { isWide, isOpen: isWide || !isFolded, toggle: () => setIsFolded(!isFolded) };
}

/** Its title, and the button for that. */
export function Fold({ isWide, isOpen, toggle, children }: ReturnType<typeof useFold> & { children: ReactNode }) {
  return isWide ? (
    children
  ) : (
    <button className="fold" aria-expanded={isOpen} onClick={toggle}>
      {children}
    </button>
  );
}
