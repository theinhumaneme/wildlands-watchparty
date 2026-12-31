// Draws the README's illustrations: node scripts/make-illustrations.mjs
import { writeFileSync } from "node:fs";

const PAGE = "#0b100e";
const PANEL = "#151c19";
const RAISED = "#202925";
const LINE = "#ffffff1f";
const TEXT = "#edf0ea";
const QUIET = "#9fada5";
const FIRE = "#f3b95f";
const PROBLEM = "#ff9d8c";
const GREEN = "#8ed3b4";
const PEOPLE = [
  ["H", FIRE],
  ["A", "#8ed3b4"],
  ["B", "#93bdf5"],
  ["C", "#f59c8b"],
  ["D", "#d0adf0"],
  ["E", "#7fd3e0"],
  ["F", "#f2a5cc"],
  ["G", "#c5d86d"],
  ["I", "#d9b8a0"],
  ["J", "#aab4ff"],
];

const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const text = (x, y, content, { size = 22, fill = TEXT, weight = 400, anchor = "start", mono = false } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}"${mono ? ' class="mono"' : ""}>${escape(content)}</text>`;
const lines = (x, y, all, options = {}) =>
  all.map((line, i) => text(x, y + i * (options.size ?? 22) * 1.4, line, options)).join("");
const box = (x, y, w, h, { fill = PANEL, stroke = LINE, round = 20, extra = "" } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round}" fill="${fill}" stroke="${stroke}" ${extra}/>`;
const person = (x, y, [letter, color], r = 26) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>` +
  text(x, y + r * 0.34, letter, { size: r * 0.95, fill: "#101613", weight: 700, anchor: "middle" });
/** A line along which something travels. */
const flow = (d, color = FIRE, { width = 4, seconds = 1.2, back = false } = {}) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-opacity=".22" stroke-width="${width}"/>` +
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="1 23" class="flow" style="animation-duration:${seconds}s${back ? ";animation-direction:reverse" : ""}"/>`;
const dashed = (d, color = QUIET) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="6 8" stroke-opacity=".8"/>`;
const flame = (x, y, size, delay = 0) =>
  `<g transform="translate(${x} ${y}) scale(${size})"><g class="flame" style="animation-delay:-${delay}s">` +
  `<path d="M0 0C-17 0-23-14-17-27C-13-20-10-19-8-22C-13-38-2-49 5-59C3-46 19-40 18-20C21-22 22-26 21-30C29-15 19 0 0 0Z" fill="#f08a3c"/>` +
  `<path d="M0-1C-10-1-13-10-8-18C-5-14-3-15-3-18C-4-27 2-32 5-37C5-28 13-24 11-12C10-5 7-1 0-1Z" fill="${FIRE}"/>` +
  `<path d="M1-1C-5-1-6-7-3-12C0-9 0-14 3-18C4-12 8-10 7-5C6-2 4-1 1-1Z" fill="#fff0c9"/></g></g>`;
const lock = (x, y, color = GREEN, size = 1) =>
  `<g transform="translate(${x} ${y}) scale(${size})"><path d="M-7-2V-8A7 7 0 0 1 7-8V-2" fill="none" stroke="${color}" stroke-width="3.5"/><rect x="-11" y="-3" width="22" height="17" rx="4" fill="${color}"/><circle cy="5.5" r="2.6" fill="${PAGE}"/></g>`;
const envelope = (x, y) =>
  `<g transform="translate(${x} ${y})"><rect x="-23" y="-16" width="46" height="32" rx="5" fill="${RAISED}" stroke="${QUIET}" stroke-width="2"/><path d="M-21-13L0 4L21-13" fill="none" stroke="${QUIET}" stroke-width="2"/>${lock(0, 4, FIRE, 0.6)}</g>`;
const number = (x, y, n) =>
  `<circle cx="${x}" cy="${y}" r="17" fill="${FIRE}"/>` +
  text(x, y + 7, String(n), { size: 20, weight: 700, fill: "#1d1405", anchor: "middle" });

/** The same map lines as on the start page. */
function contours(cx, cy, scale, count = 22, opacity = 0.09) {
  let all = "";
  for (let ring = 0; ring < count; ring++) {
    const bend = ring / count;
    const points = Array.from({ length: 73 }, (_, i) => {
      const a = (i / 72) * 2 * Math.PI;
      const wave =
        1 + 0.2 * Math.sin(2 * a + 1 + bend * 1.6) + 0.12 * Math.sin(3 * a + 4 - bend * 2.2) + 0.05 * Math.sin(5 * a + bend * 5);
      const r = (14 + ring * 30) * wave * scale;
      return `${Math.round(cx + 1.4 * r * Math.cos(a))} ${Math.round(cy + r * Math.sin(a))}`;
    });
    all += `<path d="M${points.join("L")}Z" stroke-width="${ring % 5 === 0 ? 2 : 1}"/>`;
  }
  return `<g fill="none" stroke="${FIRE}" stroke-opacity="${opacity}">${all}</g>`;
}
/** Hills from one side to the other, down to the bottom. */
function ridge(width, bottom, base, height, seed, rough = 1) {
  const points = [];
  for (let x = 0; x <= width; x += 8) {
    const u = x / 1280;
    const y =
      Math.sin(u * 5.1 + seed) * 0.5 +
      Math.sin(u * 11.7 + seed * 2.3) * 0.28 +
      Math.abs(Math.sin(u * 17 + seed * 3.1)) * 0.3 * rough +
      Math.abs(Math.sin(u * 41 + seed)) * 0.09 * rough;
    points.push(`${x} ${(base - y * height).toFixed(1)}`);
  }
  return `M0 ${bottom}L${points.join("L")}L${width} ${bottom}Z`;
}

function save(name, height, label, content, defs = "") {
  const id = `edge-${name}`;
  writeFileSync(
    new URL(`../docs/${name}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 ${height}" role="img" aria-label="${escape(label)}">
<style>
text{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.flow{animation:flow 1.2s linear infinite}
.flame{animation:flicker 1.1s ease-in-out infinite alternate;transform-origin:0 0}
.star{animation:twinkle 4s ease-in-out infinite alternate}
.beam{animation:beam 2.3s ease-in-out infinite alternate}
@keyframes flow{to{stroke-dashoffset:-24}}
@keyframes flicker{0%{transform:scale(1,1)}40%{transform:scale(.94,1.07) skewX(2deg)}70%{transform:scale(1.04,.95) skewX(-2deg)}100%{transform:scale(.97,1.04)}}
@keyframes twinkle{to{opacity:.2}}
@keyframes beam{to{opacity:.7}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<defs><clipPath id="${id}"><rect width="1280" height="${height}" rx="28"/></clipPath>${defs}</defs>
<g clip-path="url(#${id})"><rect width="1280" height="${height}" fill="${PAGE}"/>${content}</g>
</svg>\n`,
  );
}

// ---------------------------------------------------------------- hero
{
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 130 }, (_, i) => {
    const [x, y, r] = [random() * 1280, random() * 330, 0.6 + random() * 1.5];
    if (x > 60 && x < 610 && y > 125) {
      return ""; // Not behind the words
    }
    return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(1)}" fill="#fff" opacity="${(0.3 + random() * 0.6).toFixed(2)}"${i % 4 === 0 ? ` class="star" style="animation-delay:-${(random() * 6).toFixed(1)}s"` : ""}/>`;
  }).join("");
  const pine = (x, y, h) =>
    `<path d="M${x} ${y - h}L${x + h * 0.2} ${y - h * 0.62}H${x + h * 0.1}L${x + h * 0.28} ${y - h * 0.32}H${x + h * 0.14}L${x + h * 0.34} ${y}H${x - h * 0.34}L${x - h * 0.14} ${y - h * 0.32}H${x - h * 0.28}L${x - h * 0.1} ${y - h * 0.62}H${x - h * 0.2}Z"/>`;
  const pines = (from, to, y, step, size) => {
    let all = "";
    for (let x = from; x < to; x += step * (0.6 + random() * 0.8)) {
      all += pine(Math.round(x), Math.round(y + random() * 14), Math.round(size * (0.6 + random() * 0.7)));
    }
    return all;
  };
  const viewer = (x, y, color, s = 1) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-23 44C-24 14-14 4 0 4S24 14 23 44Z" fill="#070a09"/><circle cy="-10" r="14" fill="#070a09"/>` +
    `<path d="M-14-11A14 14 0 0 1 14-11M-22 30C-21 12-13 4 0 4S21 12 22 30" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/></g>`;
  const [sx, sy, sw, sh] = [640, 92, 520, 292];
  const seats = [660, 722, 784, 846, 954, 1016, 1078, 1140, 598, 1202];
  save(
    "hero",
    640,
    "Wildlands Watchparty: ten friends on a hill at night, watching a film on a huge screen between the mountains",
    `<rect width="1280" height="640" fill="url(#sky)"/>${stars}${contours(900, 240, 1.25, 24, 0.07)}
<ellipse cx="900" cy="250" rx="560" ry="330" fill="url(#halo)" class="beam"/>
<path d="${ridge(1280, 640, 400, 95, 1.2)}" fill="#1a2b26"/>
<path d="${ridge(1280, 640, 455, 80, 4.4)}" fill="#13201c"/>
<g fill="#0f1a16">${pines(0, 1280, 462, 30, 70)}</g>
<rect x="${sx - 9}" y="${sy - 9}" width="${sw + 18}" height="${sh + 18}" rx="14" fill="#060807"/>
<g clip-path="url(#screen)"><rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" fill="url(#film)"/>
<circle cx="${sx + 345}" cy="${sy + 150}" r="58" fill="#fff1cd"/><circle cx="${sx + 345}" cy="${sy + 150}" r="92" fill="#fff1cd" opacity=".22"/>
<g transform="translate(${sx} ${sy + 55}) scale(.42 .5)"><path d="${ridge(1280, 640, 300, 90, 2.6)}" fill="#a2473a"/><path d="${ridge(1280, 640, 380, 70, 5.3)}" fill="#5c2a35"/><path d="${ridge(1280, 640, 430, 40, 0.4)}" fill="#2a1622"/></g>
<rect x="${sx + 24}" y="${sy + sh - 24}" width="${sw - 48}" height="5" rx="2.5" fill="#fff" opacity=".3"/><rect x="${sx + 24}" y="${sy + sh - 24}" width="${(sw - 48) * 0.42}" height="5" rx="2.5" fill="${FIRE}"/><circle cx="${sx + 24 + (sw - 48) * 0.42}" cy="${sy + sh - 21.5}" r="8" fill="${FIRE}"/></g>
<path d="M${sx + 60} ${sy + sh + 9}V500M${sx + sw - 60} ${sy + sh + 9}V500" stroke="#060807" stroke-width="10"/>
<path d="M${sx} ${sy + sh + 9}H${sx + sw}L1240 560H560Z" fill="url(#light)" class="beam"/>
<path d="${ridge(1280, 640, 528, 26, 3.3, 0)}" fill="#0a100d"/>
${flame(900, 548, 0.95)}<path d="M868 552L932 540M868 540L932 552" stroke="#3b2417" stroke-width="9" stroke-linecap="round"/>
${seats.map((x, i) => viewer(x, 552 + Math.abs(x - 900) * 0.045 + (i % 2) * 6, PEOPLE[i][1], 1.05)).join("")}
<g fill="#050807">${pines(-20, 90, 640, 34, 190)}${pines(90, 250, 650, 44, 95)}</g>
${text(76, 176, "Wildlands", { size: 98, weight: 750 })}
${text(79, 236, "Watchparty", { size: 54, weight: 650, fill: FIRE })}
${lines(80, 290, ["Movie night with the people you miss.", "Straight from your computer to theirs."], { size: 27, fill: "#d5dcd2" })}
${["Original quality", "In sync", "End-to-end encrypted"]
  .map((label, i) => {
    const [x, w] = [
      [80, 176],
      [266, 102],
      [378, 222],
    ][i];
    return box(x, 352, w, 42, { round: 21, fill: "#0b100ecc", stroke: `${FIRE}88` }) + text(x + w / 2, 379, label, { size: 19, fill: FIRE, anchor: "middle", weight: 600 });
  })
  .join("")}`,
    `<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#070b0d"/><stop offset=".45" stop-color="#10211f"/><stop offset=".72" stop-color="#28402f"/></linearGradient>
<radialGradient id="halo"><stop stop-color="#f3a24f" stop-opacity=".6"/><stop offset=".5" stop-color="#e2803f" stop-opacity=".2"/><stop offset="1" stop-color="#e2803f" stop-opacity="0"/></radialGradient>
<linearGradient id="film" x2="0" y2="1"><stop stop-color="#3b2a57"/><stop offset=".45" stop-color="#d9694a"/><stop offset=".8" stop-color="#ffc56b"/></linearGradient>
<linearGradient id="light" x2="0" y2="1"><stop stop-color="#ffb56b" stop-opacity=".34"/><stop offset="1" stop-color="#ffb56b" stop-opacity="0"/></linearGradient>
<clipPath id="screen"><rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="8"/></clipPath>`,
  );
}

// ---------------------------------------------------------------- how a room works
{
  const guests = PEOPLE.slice(1, 5);
  save(
    "room",
    690,
    "How a room works. The film goes from the host's computer straight to each guest. The server only passes on sealed messages while people connect.",
    `${contours(640, 420, 1.1, 24, 0.06)}
${box(470, 36, 340, 150)}${text(640, 80, "Server", { size: 28, weight: 700, anchor: "middle" })}
${lines(640, 116, ["Helps people find each other.", "Never gets the film."], { size: 20, fill: QUIET, anchor: "middle" })}
${flow("M250 300C250 180 330 111 466 111", QUIET, { width: 3, seconds: 2.4 })}${flow("M814 111C950 111 1030 180 1030 300", QUIET, { width: 3, seconds: 2.4 })}
${envelope(300, 165)}${envelope(980, 165)}
${box(60, 304, 400, 326)}${person(110, 356, PEOPLE[0])}${text(150, 352, "The host", { size: 28, weight: 700 })}${text(150, 380, "picks a film", { size: 20, fill: QUIET })}
${box(96, 416, 328, 116, { fill: RAISED })}<path d="M124 442h34l14 14v50h-48z" fill="none" stroke="${FIRE}" stroke-width="3" stroke-linejoin="round"/><path d="M141 466l14 9-14 9z" fill="${FIRE}"/>
${text(194, 468, "film.mkv", { size: 23, weight: 600, mono: true })}${text(194, 498, "stays on this computer", { size: 19, fill: QUIET })}
${lines(96, 572, ["Decides who gets in, and keeps", "the clock everyone follows."], { size: 20, fill: QUIET })}
${box(820, 304, 400, 326)}${text(856, 352, "Up to nine guests", { size: 28, weight: 700 })}${text(856, 380, "open a link in their browser", { size: 20, fill: QUIET })}
${guests.map((guest, i) => person(882 + i * 74, 442, guest)).join("")}${text(1172, 450, "…", { size: 30, fill: QUIET, anchor: "middle" })}
${lines(856, 508, ["Each picks their own subtitles,", "sound track and timing.", "Anyone can play, pause and skip."], { size: 20, fill: QUIET })}
${flow("M464 440H816", FIRE, { width: 9, seconds: 0.8 })}${flow("M464 500H816", GREEN, { width: 4, seconds: 1.6 })}${flow("M464 520H816", GREEN, { width: 4, seconds: 1.6, back: true })}
${text(640, 414, "The original film", { size: 23, weight: 700, fill: FIRE, anchor: "middle" })}${text(640, 562, "Play, pause, skip, chat", { size: 21, weight: 600, fill: GREEN, anchor: "middle" })}
${lock(640, 586, GREEN, 1.1)}${text(640, 632, "Encrypted between browsers", { size: 19, fill: QUIET, anchor: "middle" })}
${number(60, 304, 1)}${number(820, 304, 2)}${number(470, 36, 3)}`,
  );
}

// ---------------------------------------------------------------- passing the film on
{
  const direct = Array.from({ length: 9 }, (_, i) => [84 + i * 57, 440]);
  const first = [
    [790, 292],
    [950, 292],
    [1110, 292],
  ];
  const second = first.flatMap(([x]) => [
    [x - 39, 450],
    [x + 39, 450],
  ]);
  const down = ([x, y], [a, b], from, to) => `M${x} ${y + from}C${x} ${y + from + 50} ${a} ${b - to - 50} ${a} ${b - to}`;
  save(
    "sharing",
    640,
    "Without help, the host sends nine copies of the film. When guests pass it on, the host sends three.",
    `${contours(950, 300, 1.05, 20, 0.06)}
${box(32, 32, 564, 576)}${box(628, 32, 620, 576, { stroke: `${FIRE}66` })}
${text(314, 84, "Everyone from the host", { size: 26, weight: 700, anchor: "middle", fill: QUIET })}${text(950, 84, "Guests pass it on", { size: 26, weight: 700, anchor: "middle" })}
${direct.map((to) => flow(down([314, 160], to, 34, 26), PROBLEM, { width: 3, seconds: 1.8 })).join("")}
${person(314, 150, PEOPLE[0], 32)}${direct.map(([x, y], i) => person(x, y, PEOPLE[i + 1], 22)).join("")}
${text(314, 528, "9 copies", { size: 44, weight: 750, fill: PROBLEM, anchor: "middle" })}${text(314, 566, "all from one connection", { size: 20, fill: QUIET, anchor: "middle" })}
${first.map((to) => flow(down([950, 160], to, 34, 28), FIRE, { width: 6, seconds: 0.9 })).join("")}
${second.map((to, i) => flow(down(first[Math.floor(i / 2)], to, 28, 24), FIRE, { width: 4 })).join("")}
${dashed(`M${second[5][0]} 424C${second[5][0]} 370 1010 380 968 312`)}${dashed(`M${second[5][0] + 14} 430C1220 330 1160 170 1020 152`)}
${flame(998, 162, 0.55)}${person(950, 150, PEOPLE[0], 32)}
${first.map(([x, y], i) => flame(x + 38, y + 10, 0.42, i * 0.4 + 0.2) + person(x, y, PEOPLE[i + 1], 26)).join("")}
${second.map(([x, y], i) => person(x, y, PEOPLE[i + 4], 23)).join("")}
${text(950, 528, "3 copies", { size: 44, weight: 750, fill: FIRE, anchor: "middle" })}${text(950, 566, "and no guest sends more than two", { size: 20, fill: QUIET, anchor: "middle" })}
${text(1232, 128, "- - backups", { size: 18, fill: QUIET, anchor: "end" })}`,
  );
}

// ---------------------------------------------------------------- the link and who sees what
{
  const row = (x, y, label, yes) =>
    (yes
      ? `<path d="M${x} ${y - 7}l6 7 12-14" fill="none" stroke="${GREEN}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M${x + 2} ${y - 14}l13 13m0-13l-13 13" stroke="${PROBLEM}" stroke-width="3.5" stroke-linecap="round"/>`) +
    text(x + 34, y, label, { size: 21, fill: yes ? TEXT : QUIET });
  save(
    "sealed",
    700,
    "The part of the link after the hash holds the room's secret. Browsers never send it to the server, so the server can't read anything.",
    `${contours(330, 420, 1.1, 22, 0.05)}
${text(640, 66, "The link is the key", { size: 32, weight: 750, anchor: "middle" })}
${box(60, 98, 1160, 78, { fill: RAISED, round: 39 })}
${text(98, 146, "wildlands…workers.dev/r/", { size: 25, mono: true, fill: QUIET })}${text(462, 146, "x7Kd2…", { size: 25, mono: true })}
<rect x="566" y="106" width="646" height="62" rx="31" fill="${FIRE}"/>${text(594, 146, "#", { size: 27, mono: true, fill: "#1d1405", weight: 700 })}
${text(630, 146, "9fQ1vT…room secret", { size: 25, mono: true, fill: "#1d1405", weight: 600 })}${text(932, 146, "b3Lm…host's key", { size: 25, mono: true, fill: "#1d1405", weight: 600 })}
<path d="M98 194v12h448v-12" fill="none" stroke="${QUIET}" stroke-width="2"/><path d="M590 194v12h600v-12" fill="none" stroke="${FIRE}" stroke-width="2"/>
${text(322, 236, "The server sees this", { size: 21, anchor: "middle", fill: QUIET })}${text(890, 236, "Browsers never send this part", { size: 21, anchor: "middle", fill: FIRE, weight: 600 })}
${box(60, 272, 560, 388)}${text(96, 322, "What the server can tell", { size: 26, weight: 700 })}
${["That a room exists, and how many are in it", "When people connect, and from which address", "How much goes through a relay, if one is used"].map((label, i) => row(96, 368 + i * 38, label, true)).join("")}
${["Names, chat or the film's title", "Who plays, pauses or skips", "Any part of the film", "The room's secret"].map((label, i) => row(96, 494 + i * 38, label, false)).join("")}
${box(660, 272, 560, 388)}${text(696, 322, "What protects a room", { size: 26, weight: 700 })}
${[
  ["Sealed", "Setup messages are encrypted (AES-GCM)."],
  ["Signed", "Everyone has a key pair that can't be copied out (ECDSA)."],
  ["Approved", "Without the host's yes, there's no connection at all."],
  ["Fingerprinted", "Film passed on by guests must match the host's."],
]
  .map(([title, about], i) => lock(710, 370 + i * 76, GREEN, 1.05) + text(744, 372 + i * 76, title, { size: 22, weight: 700 }) + text(744, 400 + i * 76, about, { size: 18, fill: QUIET }))
  .join("")}`,
  );
}

// ---------------------------------------------------------------- staying together
{
  const strip = (y, shift, who, note, color) => {
    let frames = "";
    for (let i = -1; i < 14; i++) {
      frames += `<rect x="${250 + i * 62 + shift}" y="${y - 21}" width="54" height="42" rx="6" fill="${i < 7 ? `${who[1]}66` : RAISED}"/>`;
    }
    return `<g clip-path="url(#strips)">${frames}</g>${person(110, y, who, 25)}${text(1006, y + 7, note, { size: 20, fill: color })}`;
  };
  save(
    "together",
    690,
    "How everyone stays together. Small differences are left alone, medium ones are made up by playing slightly faster or slower, and large ones by jumping.",
    `${contours(1000, 200, 1, 20, 0.05)}
${text(60, 72, "One clock, kept by the host", { size: 30, weight: 750 })}
${strip(134, 0, PEOPLE[0], "The host's clock", FIRE)}${strip(200, -3, PEOPLE[1], "0.05 s behind: fine", GREEN)}${strip(266, -26, PEOPLE[2], "0.4 s: up to 5% faster", "#93bdf5")}${strip(332, -186, PEOPLE[3], "3 s behind: jumps", PROBLEM)}
<path d="M684 100V366" stroke="${TEXT}" stroke-width="3"/><path d="M675 92h18l-9 14z" fill="${TEXT}"/>
${text(60, 440, "If someone has to load, the film waits for them", { size: 30, weight: 750 })}
<path d="M80 540H1200" stroke="${RAISED}" stroke-width="14" stroke-linecap="round"/><path d="M80 540H420" stroke="${FIRE}" stroke-width="14" stroke-linecap="round"/><path d="M800 540H1200" stroke="${FIRE}" stroke-width="14" stroke-linecap="round"/>
<path d="M440 540H780" stroke="${PEOPLE[2][1]}" stroke-width="14" stroke-dasharray="2 20" stroke-linecap="round" class="flow"/>
${[
  [240, "Everyone watches", "Each has up to 30 s loaded"],
  [610, "Bo runs out of film", "Everyone stops at the same picture"],
  [1010, "Everyone goes on", "Once Bo has 5 s loaded"],
]
  .map(([x, a, b]) => text(x, 592, a, { size: 23, weight: 700, anchor: "middle" }) + text(x, 624, b, { size: 19, fill: QUIET, anchor: "middle" }))
  .join("")}
${person(610, 500, PEOPLE[2], 22)}<g transform="translate(240 500)"><path d="M-8-12L13 0L-8 12Z" fill="${FIRE}"/></g><g transform="translate(1010 500)"><path d="M-8-12L13 0L-8 12Z" fill="${FIRE}"/></g>`,
    `<clipPath id="strips"><rect x="160" y="90" width="820" height="280" rx="8"/></clipPath>`,
  );
}

// ---------------------------------------------------------------- from file to picture
{
  const pieces = Array.from({ length: 12 }, (_, i) => `<rect x="${346 + (i % 4) * 46}" y="${168 + Math.floor(i / 4) * 46}" width="38" height="38" rx="7" fill="${FIRE}" opacity="${0.35 + ((i * 5) % 7) / 10}"/>`).join("");
  save(
    "film",
    520,
    "From file to picture. The file is sent in pieces, each checked. The picture is never converted, and sound only if the browser can't play it.",
    `${contours(640, 260, 1.05, 22, 0.05)}
${box(40, 120, 220, 250)}<path d="M112 160h52l24 24v76h-76z" fill="none" stroke="${FIRE}" stroke-width="4" stroke-linejoin="round"/><path d="M138 200l24 15-24 15z" fill="${FIRE}"/>
${text(150, 306, "MP4 or MKV", { size: 23, weight: 700, anchor: "middle" })}${text(150, 336, "on the host's disk", { size: 18, fill: QUIET, anchor: "middle" })}
${flow("M264 245H324", FIRE, { width: 6 })}
${box(328, 120, 214, 250)}${pieces}${text(435, 340, "256 KB pieces", { size: 22, weight: 700, anchor: "middle" })}
${flow("M546 245H606", FIRE, { width: 6 })}
${box(610, 120, 200, 250)}${lock(710, 196, GREEN, 2.6)}${text(710, 288, "Checked", { size: 23, weight: 700, anchor: "middle" })}${lines(710, 318, ["by fingerprint, if it", "came from a guest"], { size: 18, fill: QUIET, anchor: "middle" })}
${flow("M814 215C850 215 850 150 892 150", FIRE, { width: 6 })}${flow("M814 275C850 275 850 340 892 340", "#93bdf5", { width: 4 })}
${box(896, 76, 344, 140, { stroke: `${FIRE}88` })}${text(926, 124, "Picture", { size: 25, weight: 700, fill: FIRE })}${lines(926, 158, ["Never converted. Every frame", "arrives as it is in the file."], { size: 19, fill: QUIET })}
${box(896, 266, 344, 160, { stroke: "#93bdf588" })}${text(926, 314, "Sound", { size: 25, weight: 700, fill: "#93bdf5" })}${lines(926, 348, ["Untouched if the browser plays it.", "DTS, TrueHD and AC-3 are", "converted on each device."], { size: 19, fill: QUIET })}
${text(150, 88, "Host", { size: 20, weight: 700, fill: QUIET, anchor: "middle" })}${text(710, 88, "Each guest's browser", { size: 20, weight: 700, fill: QUIET, anchor: "middle" })}
${text(640, 474, "Subtitles are found by the host's browser and sent as text, so each person can place and size their own.", { size: 20, fill: QUIET, anchor: "middle" })}`,
  );
}

// ---------------------------------------------------------------- passing the torch
{
  const torch = (x, y, who, name, about, delay) =>
    `<path d="M${x} ${y}V${y + 78}" stroke="#6b4a2c" stroke-width="13" stroke-linecap="round"/>${flame(x, y + 6, 1.35, delay)}${person(x, y + 118, who, 31)}` +
    text(x, y + 184, name, { size: 24, weight: 700, anchor: "middle" }) +
    lines(x, y + 214, about, { size: 19, fill: QUIET, anchor: "middle" });
  const signed = (from, to, label) =>
    flow(`M${from + 60} 168C${from + 130} 128 ${to - 130} 128 ${to - 60} 168`, GREEN, { width: 4 }) + text((from + to) / 2, 118, label, { size: 20, fill: GREEN, weight: 600, anchor: "middle" });
  save(
    "torch",
    440,
    "The host can hand the room to someone else with a signature. If the host disappears, whoever has been there longest takes over.",
    `${contours(640, 210, 1.05, 22, 0.05)}
${torch(220, 130, PEOPLE[0], "Hana opens the room", ["and the link names their key"], 0)}${torch(640, 130, PEOPLE[1], "Ana hosts next", ["and can pick another film"], 0.5)}${torch(1060, 130, PEOPLE[2], "Bo takes over", ["If Ana is gone for 30 seconds"], 0.9)}
${signed(220, 640, "Hana signs")}${signed(640, 1060, "signed in advance")}`,
  );
}
