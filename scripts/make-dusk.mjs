// Paints the sunset behind the first page, and the pines on its sides: node scripts/make-dusk.mjs
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();
const images = await page.evaluate(() => {
  const [W, H] = [2560, 1440];
  const SUN = [1090, 800, 104];
  const TOWER = [1512, 940]; // Where the lookout in Campfire.tsx stands
  const PAGE = "#0b100e";
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const canvasOf = (width, height) => {
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    return [canvas, canvas.getContext("2d")];
  };
  const gradient = (c, from, to, stops) => {
    const fill = c.createLinearGradient(0, from, 0, to);
    stops.forEach(([at, color]) => fill.addColorStop(at, color));
    return fill;
  };

  /** A line of hills: smooth noise, finer and weaker with every octave. */
  const hills = (scale, octaves, isSharp) => {
    const values = Array.from({ length: 1024 }, random);
    const noise = (x) => {
      const i = Math.floor(x);
      const t = x - i;
      const s = t * t * (3 - 2 * t);
      return values[i & 1023] * (1 - s) + values[(i + 1) & 1023] * s;
    };
    return (x) => {
      let [sum, size, frequency, total] = [0, 1, 1 / scale, 0];
      for (let o = 0; o < octaves; o++) {
        const v = noise(100 + x * frequency + o * 37);
        sum += size * (isSharp ? (1 - Math.abs(2 * v - 1)) ** 1.5 : v);
        total += size;
        size *= 0.42;
        frequency *= 2.2;
      }
      return sum / total;
    };
  };

  /** Adds a pine to the path: boughs that hang a little, longer towards the ground. */
  const pine = (c, x, foot, h) => {
    const w = h * (0.16 + random() * 0.06);
    const steps = Math.min(26, Math.max(5, Math.round(h / 9)));
    c.moveTo(x, foot - h);
    for (const side of [1, -1]) {
      const points = [];
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const reach = w * t ** 0.8 * (0.7 + random() * 0.5);
        points.push(
          [x + side * reach, foot - h + h * (t + 0.25 / steps)],
          [x + side * reach * 0.42, foot - h + h * (t - 0.15 / steps)],
        );
      }
      (side === 1 ? points : points.reverse()).forEach((point) => c.lineTo(...point));
    }
    c.closePath();
  };

  const [scene, c] = canvasOf(W, H);
  c.fillStyle = gradient(c, 0, 900, [
    [0, "#140f22"],
    [0.24, "#291738"],
    [0.46, "#53234d"],
    [0.64, "#96364f"],
    [0.79, "#db5b41"],
    [0.91, "#fb9148"],
    [1, "#ffc069"],
  ]);
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 170; i++) {
    const y = random() ** 1.5 * 480;
    c.fillStyle = `rgba(255,232,220,${(0.15 + random() * 0.5) * (1 - y / 520)})`;
    c.beginPath();
    c.arc(random() * W, y, 0.7 + random() * 1.2, 0, 7);
    c.fill();
  }
  // Long clouds, lit from below
  for (const [x, y, length, thick, color] of [
    [420, 590, 1000, 26, "#b8434e"],
    [1980, 545, 1100, 30, "#9b3850"],
    [1700, 655, 760, 18, "#e96a45"],
    [700, 690, 620, 14, "#f07f49"],
    [2330, 700, 600, 16, "#f58a4a"],
    [150, 480, 700, 22, "#6f2b50"],
  ]) {
    const line = hills(90, 3);
    c.beginPath();
    for (let step = 0; step <= 200; step++) {
      const t = step / 200;
      c.lineTo(x + (t - 0.5) * length, y - Math.sin(Math.PI * t) ** 0.7 * thick * (0.3 + 1.3 * line(t * length)));
    }
    for (let step = 200; step >= 0; step--) {
      const t = step / 200;
      c.lineTo(x + (t - 0.5) * length, y + Math.sin(Math.PI * t) * thick * 0.25);
    }
    c.fillStyle = color;
    c.globalAlpha = 0.62;
    c.fill();
    c.globalAlpha = 1;
  }
  const glow = (radius, alpha) => {
    const light = c.createRadialGradient(SUN[0], SUN[1], 0, SUN[0], SUN[1], radius);
    light.addColorStop(0, `rgba(255,190,96,${alpha})`);
    light.addColorStop(0.45, `rgba(255,140,74,${alpha * 0.36})`);
    light.addColorStop(1, "rgba(255,120,70,0)");
    c.globalCompositeOperation = "screen";
    c.fillStyle = light;
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "source-over";
  };
  glow(620, 0.75);
  c.fillStyle = "#fff0c4";
  c.beginPath();
  c.arc(...SUN, 0, 7);
  c.fill();

  // From far to near: where it is, how high, how wide its hills are, its color, the haze at its foot, and its trees
  [
    [905, 190, 520, "#e0683f", "#f58d4a", 0, true],
    [965, 170, 430, "#b34549", "#d95d47", 0, true],
    [1040, 180, 560, "#7c2f4e", "#a8414e", 0, true],
    [1120, 130, 620, "#4d2147", "#74304f", 26],
    [1215, 140, 700, "#2e1838", "#4a2147", 58],
    [1330, 130, 620, "#1a1128", "#25152f", 112],
  ].forEach(([base, height, scale, color, haze, tree, isSharp], layer) => {
    const line = hills(scale, isSharp ? 5 : 4, isSharp);
    const top = (x) => {
      const y = base - line(x) * height * (0.7 + (0.5 * Math.abs(x - W / 2)) / (W / 2));
      const near = layer === 2 ? Math.exp(-(((x - TOWER[0]) / 95) ** 2)) : 0;
      return y + (TOWER[1] - y) * near;
    };
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W; x += 3) {
      c.lineTo(x, top(x));
    }
    c.lineTo(W, H);
    for (let x = -tree; tree && x < W + tree; x += tree * (0.2 + random() * 0.42)) {
      pine(c, x, top(Math.min(Math.max(x, 0), W)) + tree * 0.3, tree * (0.6 + random() ** 2 * 1.1));
    }
    c.fillStyle = gradient(c, base - height * 0.75, base + 80, [
      [0, color],
      [1, haze],
    ]);
    c.fill("nonzero");
    if (layer < 3) {
      glow(480 - layer * 60, 0.34 - layer * 0.1);
    }
  });
  c.fillStyle = gradient(c, 1290, H, [
    [0, "#0b100e00"],
    [1, PAGE],
  ]);
  c.fillRect(0, 1290, W, H);

  // A little grain, or the sky would show bands
  const pixels = c.getImageData(0, 0, W, H);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = (random() - 0.5) * 6;
    for (let k = 0; k < 3; k++) {
      pixels.data[i + k] += grain;
    }
  }
  c.putImageData(pixels, 0, 0);

  const sides = [
    [
      [40, 1210],
      [215, 900],
      [345, 610],
      [455, 380],
    ],
    [
      [600, 1080],
      [430, 1260],
      [270, 700],
      [150, 420],
    ],
  ].map((trees) => {
    const [side, s] = canvasOf(640, 1300);
    s.fillStyle = gradient(s, 0, 1300, [
      [0, "#1b1029"],
      [0.6, "#120d1b"],
      [1, PAGE],
    ]);
    for (const [x, h] of trees) {
      s.beginPath();
      pine(s, x, 1310, h);
      s.fill();
    }
    return side;
  });
  return [scene, ...sides].map((canvas) => canvas.toDataURL("image/webp", 0.86).split(",")[1]);
});
["dusk", "pines-left", "pines-right"].forEach((name, i) =>
  writeFileSync(new URL(`../public/${name}.webp`, import.meta.url), Buffer.from(images[i], "base64")),
);
await browser.close();
