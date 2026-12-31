import type { CSSProperties, ReactNode } from "react";

const HAIR = ["#2a1c16", "#5a3420", "#17130f", "#8a5a2c", "#3b2418"];
const SKIN = ["#d99a6c", "#8f5a3a", "#eab48a", "#b87848"];

/** An arm that hangs down, and goes up when everyone cheers. */
const Arm = ({ side, x, y }: { side: 1 | -1; x: number; y: number }) => (
  <g transform={`translate(${side * x} ${y}) scale(${side} 1)`}>
    <g className="arm">
      <path className="sleeve" d="M0 0L5 25" />
      <circle className="hand" cx="5.5" cy="29" r="4.2" />
    </g>
  </g>
);

interface FriendProps {
  /** Which person this is, of how many. */
  i: number;
  of: number;
  x: number;
  y: number;
  size: number;
  children: ReactNode;
}

const Friend = ({ i, of, x, y, size, children }: FriendProps) =>
  i < of && (
    <g className="seat" transform={`translate(${x} ${y}) scale(${size})`}>
      <g
        className="friend"
        style={
          {
            color: `var(--person-${i})`,
            "--hair": HAIR[i % HAIR.length],
            "--skin": SKIN[i % SKIN.length],
            "--wait": `${-i * 0.73}s`,
          } as CSSProperties
        }
      >
        {children}
      </g>
    </g>
  );

/** Across the fire, so it lights their faces. */
const Across = ({ children }: { children: ReactNode }) => (
  <>
    <Arm side={-1} x={16} y={-41} />
    <Arm side={1} x={16} y={-41} />
    <path className="clothes" d="M-25 0C-28-22-25-45-11-49H11C25-45 28-22 25 0Z" />
    <path className="trousers" d="M-35 1C-41-13-18-19 0-9C18-19 41-13 35 1Z" />
    <g className="head">
      {children}
      <path className="face" d="M-3.2-62.5v1.6M4.2-62.5v1.6M-2.6-57Q.5-54 3.6-57" />
    </g>
  </>
);

/** On this side of the fire: dark, with light around the edge. */
const Near = ({ away, children }: { away: number; children: ReactNode }) => (
  <>
    <Arm side={-1} x={20} y={-42} />
    <Arm side={1} x={20} y={-42} />
    <g className="edge">
      <path d="M-35 4C-37-24-28-46-9-51H9C28-46 37-24 35 4Z" />
      <g className="head">{children}</g>
    </g>
    <g className="dark" transform={`translate(${away} 2)`}>
      <path d="M-35 4C-37-24-28-46-9-51H9C28-46 37-24 35 4Z" />
      <g className="head">{children}</g>
    </g>
  </>
);

/** Next to the fire, looking at it, with a marshmallow. */
const Beside = () => (
  <>
    <path className="stick" d="M20-27L74-54" />
    <rect className="marshmallow" x="70" y="-61" width="12" height="10" rx="3" />
    <path className="clothes" d="M-24 2C-29-20-20-46-5-49C8-50 12-38 8-24L6 2Z" />
    <path className="trousers" d="M-22 3C-22-12-4-14 6-12L20-33C25-39 34-34 33-28L36-5L45-2C48 0 47 3 44 3Z" />
    <path className="sleeve" d="M-3-40L9-24L24-30" />
    <circle className="hand" cx="26" cy="-30" r="4" />
    <g className="head">
      <path className="skin" d="M-9-60C-9-75 12-75 11-62L15-57L11-55C11-48-1-46-5-51Z" />
      <path className="hair" d="M-11-53C-17-68-8-77 3-75C11-74 13-69 11-66C3-66-1-64-2-58C-4-56-7-52-11-53Z" />
    </g>
  </>
);

const face = <circle className="skin" cx=".5" cy="-60" r="11.5" />;

/** The camp behind pages where there's only something to wait for or to read. */
export const Outside = () => (
  <div className="scenery outside">
    <Campfire />
  </div>
);

/** A lookout far away on a ridge of dusk.webp, which this covers in the same way. Its light answers the fire. */
const Lookout = () => (
  <svg className="lookout" viewBox="0 0 2560 1440" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <defs>
      <radialGradient id="lamp">
        <stop stopColor="#ffe9a8" stopOpacity=".95" />
        <stop offset=".3" stopColor="#ffc766" stopOpacity=".4" />
        <stop offset="1" stopColor="#ffb25e" stopOpacity="0" />
      </radialGradient>
    </defs>
    <g transform="translate(1512 946)">
      <path className="legs" d="M-27 4L-19-74M27 4L19-74M-25-14L21-44M25-14L-21-44M-21-44L19-72M21-44L-19-72" />
      <path d="M-37-79H37V-73H-37ZM-25-108H25V-76H-25ZM-36-106L-7-127H7L36-106ZM-1.5-142h3v18h-3Z" />
      <path className="legs" d="M-35-91H35M-35-92V-76M35-92V-76" />
      <path className="window" d="M-20-103H-3V-89H-20ZM3-103H20V-89H3Z" />
      <circle className="lamp" cy="-96" r="105" fill="url(#lamp)" />
    </g>
  </svg>
);

/**
 * Friends around a fire, up to ten, each in the color they have in the room. The fire is low until something good is
 * about to happen, like someone typing their name, and then everyone cheers.
 */
export function Campfire({ people = 10 }: { people?: number }) {
  return (
    <>
      <Lookout />
      <svg className="campfire" viewBox="80 0 640 250" aria-hidden="true">
        <defs>
          <radialGradient id="firelight">
            <stop stopColor="#ffb25e" stopOpacity=".75" />
            <stop offset=".35" stopColor="#f08a3c" stopOpacity=".3" />
            <stop offset="1" stopColor="#f08a3c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ground" x2="0" y2="1">
            <stop stopColor="#170e18" stopOpacity="0" />
            <stop offset=".45" stopColor="#170e18" />
            <stop offset="1" stopColor="#140d1b" />
          </linearGradient>
        </defs>
        <rect className="ground" x="-1200" y="110" width="3200" height="150" fill="url(#ground)" />
        <ellipse className="firelight" cx="400" cy="172" rx="400" ry="125" fill="url(#firelight)" />

        <Friend of={people} i={4} x={226} y={176} size={0.92}>
          <Across>
            <path className="hair" d="M-14-38C-20-62-12-76 1-76S21-62 15-38Z" />
            {face}
            <path className="hair" d="M-12-58C-12-74 13-77 13-58C7-62 1-64-1-69C-3-64-8-61-12-58Z" />
          </Across>
        </Friend>
        <Friend of={people} i={0} x={312} y={166} size={0.86}>
          <Across>
            {face}
            <path className="wool" d="M-13-62C-14-80 15-80 14-62Z" />
            <circle className="wool" cx=".5" cy="-78" r="4" />
          </Across>
        </Friend>
        <Friend of={people} i={1} x={488} y={166} size={0.86}>
          <Across>
            {face}
            <path
              className="hair"
              d="M-12-58C-19-62-17-72-10-73C-8-81 3-82 6-77C15-78 19-68 14-60C10-60 11-65 7-66C1-64-6-67-8-64C-9-61-10-58-12-58Z"
            />
          </Across>
        </Friend>
        <Friend of={people} i={5} x={574} y={176} size={0.92}>
          <Across>
            <circle className="hair" cx="1" cy="-77" r="6.5" />
            {face}
            <path className="hair" d="M-12-59C-13-75 14-75 13-59C9-66-5-68-12-59Z" />
          </Across>
        </Friend>

        <Friend of={people} i={2} x={122} y={204} size={1.02}>
          <Beside />
        </Friend>
        <g transform="translate(800 0) scale(-1 1)">
          <Friend of={people} i={3} x={122} y={204} size={1.02}>
            <Beside />
          </Friend>
        </g>

        <path className="log" d="M362 208L436 192M364 192L438 208" />
        <g transform="translate(400 200)">
          <g className="flame">
            <path
              d="M0 0C-17 0-23-14-17-27C-13-20-10-19-8-22C-13-38-2-49 5-59C3-46 19-40 18-20C21-22 22-26 21-30C29-15 19 0 0 0Z"
              fill="#ee7f33"
            />
            <path
              d="M0-1C-10-1-13-10-8-18C-5-14-3-15-3-18C-4-27 2-32 5-37C5-28 13-24 11-12C10-5 7-1 0-1Z"
              fill="#f8bd62"
            />
            <path d="M1-1C-5-1-6-7-3-12C0-9 0-14 3-18C4-12 8-10 7-5C6-2 4-1 1-1Z" fill="#fff0c9" />
          </g>
          {[-14, 9, -4, 16, 2, -10, 12].map((x, i) => (
            <circle
              key={x}
              className="spark"
              cx={x}
              cy="-30"
              r={1.3 + (i % 3) * 0.4}
              style={{ "--drift": `${(i % 2 ? 1 : -1) * (8 + i * 4)}px`, "--wait": `${-i * 0.47}s` } as CSSProperties}
            />
          ))}
        </g>

        <Friend of={people} i={8} x={196} y={248} size={1.12}>
          <Near away={-2.4}>
            <circle cy="-63" r="13.5" />
            <path d="M-14-62C-15-82 15-82 14-62L16-60H-16Z" />
          </Near>
        </Friend>
        <Friend of={people} i={6} x={292} y={252} size={1.12}>
          <Near away={-1.6}>
            <path d="M-14-34C-20-60-14-78 0-78S20-60 14-34Z" />
          </Near>
        </Friend>
        <Friend of={people} i={7} x={508} y={252} size={1.12}>
          <Near away={1.6}>
            <circle cy="-63" r="13.5" />
            <circle cy="-80" r="7" />
          </Near>
        </Friend>
        <Friend of={people} i={9} x={604} y={248} size={1.12}>
          <Near away={2.4}>
            <path d="M-10-50C-20-54-19-66-14-69C-14-79-3-82 1-79C10-83 17-75 15-69C21-63 18-52 10-50Z" />
          </Near>
        </Friend>
      </svg>
    </>
  );
}
