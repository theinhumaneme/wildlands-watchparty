// Renders the mountains behind the first page: node scripts/make-dusk.mjs
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();
const image = await page.evaluate(() => {
  const [W, H] = [2560, 1440];
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const c = canvas.getContext("2d");
  let seed = 20;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const css = (color, alpha = 1) => `rgba(${color.map(Math.round).join()},${alpha})`;
  const PAGE = [11, 16, 14];
  const HAZE = [104, 122, 116];
  const [SUN_X, SUN_Y] = [W * 0.5, H * 0.63];

  /** Smooth noise along a line, finer and weaker with every octave. Sharp where it turns, like a ridge. */
  const noise = () => {
    const values = Array.from({ length: 1024 }, random);
    return (x) => {
      const i = Math.floor(x);
      const t = x - i;
      const s = t * t * (3 - 2 * t);
      return values[i & 1023] * (1 - s) + values[(i + 1) & 1023] * s;
    };
  };
  const ridges = (scale, octaves) => {
    const n = noise();
    const from = random() * 500;
    return (x) => {
      let [sum, size, frequency, total] = [0, 1, 1 / scale, 0];
      for (let o = 0; o < octaves; o++) {
        const v = 1 - Math.abs(2 * n(from + x * frequency + o * 37) - 1);
        sum += size * v * v;
        total += size;
        size *= 0.47;
        frequency *= 2.13;
      }
      return sum / total;
    };
  };

  const sky = c.createLinearGradient(0, 0, 0, H * 0.75);
  [
    [0, PAGE],
    [0.3, [14, 25, 25]],
    [0.6, [32, 52, 51]],
    [0.82, [72, 92, 86]],
    [1, [122, 124, 104]],
  ].forEach(([at, color]) => sky.addColorStop(at, css(color)));
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  const glow = (radius, alpha, color = [255, 158, 78]) => {
    c.save();
    c.globalCompositeOperation = "screen";
    c.translate(SUN_X, SUN_Y);
    c.scale(1.9, 1);
    const light = c.createRadialGradient(0, 0, 0, 0, 0, radius);
    light.addColorStop(0, css(color, alpha));
    light.addColorStop(0.4, css(color, alpha * 0.38));
    light.addColorStop(1, css(color, 0));
    c.fillStyle = light;
    c.fillRect(-W, -H, 2 * W, 2 * H);
    c.restore();
  };
  glow(760, 0.62);
  glow(260, 0.5, [255, 206, 140]);
  for (let i = 0; i < 220; i++) {
    const y = random() ** 1.7 * H * 0.42;
    c.fillStyle = css([235, 240, 235], (0.12 + random() * 0.45) * (1 - y / (H * 0.45)));
    c.beginPath();
    c.arc(random() * W, y, 0.6 + random() * 1.1, 0, 7);
    c.fill();
  }

  const LAYERS = 9;
  for (let layer = 0; layer < LAYERS; layer++) {
    const near = layer / (LAYERS - 1);
    const base = H * (0.66 + 0.335 * near ** 1.25);
    const height = H * (0.17 - 0.09 * near);
    const line = ridges(620 - 180 * near, 8);
    const isForest = layer >= 5;
    const top = (x) => {
      const middle = Math.abs(x - SUN_X) / (W / 2);
      return base - line(x) * height * (0.55 + 0.75 * middle); // Lower in the middle, where the light comes through
    };
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W; x += 2) {
      c.lineTo(x, top(x));
    }
    c.lineTo(W, H);
    if (isForest) {
      const size = 16 + 62 * ((layer - 5) / 3) ** 1.6;
      for (let x = -size; x < W + size; x += size * (0.16 + random() * 0.3)) {
        const h = size * (0.65 + random() * 0.9);
        const [foot, w] = [top(Math.min(Math.max(x, 0), W)) + size * 0.35, h * (0.17 + random() * 0.07)];
        const steps = Math.max(4, Math.round(h / 7));
        c.moveTo(x, foot - h);
        for (let side = 1; side >= -1; side -= 2) {
          const branches = [];
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const reach = w * t ** 0.85 * (0.75 + random() * 0.45);
            branches.push(
              [x + side * reach, foot - h + h * t],
              [x + side * reach * 0.52, foot - h + h * (t - 0.25 / steps)],
            );
          }
          if (side === 1) {
            branches.forEach((point) => c.lineTo(...point));
          } else {
            branches.reverse().forEach((point) => c.lineTo(...point));
          }
        }
        c.closePath();
      }
    }
    const far = (1 - near) ** 1.5;
    const color = mix(mix([24, 38, 34], PAGE, near ** 0.7), HAZE, far * 0.6);
    // Mist gathers at the foot of each range, so the next one stands out from it
    const mist = mix(color, HAZE, 0.42 * (1 - near) ** 0.9);
    const fill = c.createLinearGradient(0, base - height * 1.1, 0, base + H * 0.035);
    fill.addColorStop(0, css(color));
    fill.addColorStop(0.45, css(mix(color, mist, 0.35)));
    fill.addColorStop(1, css(mist));
    c.fillStyle = fill;
    c.fill();
    if (layer < LAYERS - 2) {
      glow(520 - 30 * layer, 0.34 * (1 - near) ** 0.8);
    }
  }
  const end = c.createLinearGradient(0, H * 0.93, 0, H);
  end.addColorStop(0, css(PAGE, 0));
  end.addColorStop(1, css(PAGE));
  c.fillStyle = end;
  c.fillRect(0, H * 0.93, W, H);

  // A little grain, or the sky would show bands
  const pixels = c.getImageData(0, 0, W, H);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = (random() - 0.5) * 5;
    for (let k = 0; k < 3; k++) {
      pixels.data[i + k] += grain;
    }
  }
  c.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/webp", 0.8).split(",")[1];
});
writeFileSync(new URL("../public/dusk.webp", import.meta.url), Buffer.from(image, "base64"));
await browser.close();
