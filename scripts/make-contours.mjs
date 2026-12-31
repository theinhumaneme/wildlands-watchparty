// Draws the map lines behind the start page: node scripts/make-contours.mjs > public/contours.svg
const RINGS = 26;
const POINTS = 40;
const at = (ring, angle) => {
  const bend = ring / RINGS;
  const wave =
    1 +
    0.2 * Math.sin(2 * angle + 1 + bend * 1.6) +
    0.12 * Math.sin(3 * angle + 4 - bend * 2.2) +
    0.05 * Math.sin(5 * angle + bend * 5);
  const radius = (18 + ring * 34) * wave;
  return [1050 + 1.35 * radius * Math.cos(angle), 420 + radius * Math.sin(angle)].map(Math.round);
};
const middle = ([a, b], [c, d]) => `${(a + c) / 2} ${(b + d) / 2}`;
const rings = Array.from({ length: RINGS }, (_, ring) => {
  const points = Array.from({ length: POINTS }, (_, i) => at(ring, (i / POINTS) * 2 * Math.PI));
  const curves = points.map((point, i) => `Q${point.join(" ")} ${middle(point, points[(i + 1) % POINTS])}`);
  const width = ring % 5 === 0 ? ' stroke-width="2"' : "";
  return `<path${width} d="M${middle(points.at(-1), points[0])}${curves.join("")}Z"/>`;
});
console.log(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" fill="none" stroke="#f3b95f">${rings.join("\n")}</svg>`,
);
