import { useEffect, useRef } from "react";

const EVERY = 400;
/** The glow, and what's around it for its soft edge. It's this small because it's only a blur. */
const [WIDTH, HEIGHT, EDGE_X, EDGE_Y] = [160, 90, 16, 9];

/** The film's own colors, spread softly behind it. It takes a tiny copy of the picture a few times a second. */
export function Glow({ video }: { video: HTMLVideoElement }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const shown = canvas.current!.getContext("2d")!;
    const copy = new OffscreenCanvas(32, 18).getContext("2d")!;
    copy.globalAlpha = 0.35; // Each copy only tints the last, so that cuts don't flash
    // As a style, the browser would blur it again for every frame of the film. Older Safaris can't do it here.
    const canBlur = "filter" in shown;
    shown.canvas.classList.toggle("sharp", !canBlur);
    if (canBlur) {
      shown.filter = "blur(5.5px) saturate(1.5)";
    }
    const timer = setInterval(() => {
      if (!document.hidden && !document.fullscreenElement && video.readyState > 1) {
        copy.drawImage(video, 0, 0, 32, 18);
        shown.clearRect(0, 0, WIDTH, HEIGHT);
        shown.drawImage(copy.canvas, EDGE_X, EDGE_Y, WIDTH - 2 * EDGE_X, HEIGHT - 2 * EDGE_Y);
      }
    }, EVERY);
    return () => clearInterval(timer);
  }, [video]);

  return <canvas ref={canvas} className="glow" width={WIDTH} height={HEIGHT} aria-hidden="true" />;
}
