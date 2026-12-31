import { SKIP_STEP } from "../../shared/constants";

function SkipLength() {
  return (
    <text x="12" y="15.75" fontSize="8.5" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">
      {SKIP_STEP}
    </text>
  );
}

const SHAPES = {
  play: <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" />,
  pause: <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none" />,
  back: (
    <>
      <path d="M12 4.5A8.25 8.25 0 1 1 3.75 12.75M15 1.5l-3 3 3 3" />
      <SkipLength />
    </>
  ),
  skip: (
    <>
      <path d="M12 4.5a8.25 8.25 0 1 0 8.25 8.25M9 1.5l3 3-3 3" />
      <SkipLength />
    </>
  ),
  sound: <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />,
  muted: <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5" />,
  fullscreen: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  settings: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" />,
  film: <path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9.7h4M4 14.3h4M16 9.7h4M16 14.3h4" />,
};

/** Always next to or inside something with a name of its own. */
export function Icon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[name]}
    </svg>
  );
}
