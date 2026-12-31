import { useEffect, useRef } from "react";

const EVERY = 400;

/** The film's own colors, spread softly behind it. It takes a tiny copy of the picture a few times a second. */
export function Glow({ video }: { video: HTMLVideoElement }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    context.globalAlpha = 0.35; // Each copy only tints the last, so that cuts don't flash
    const timer = setInterval(() => {
      if (!document.hidden && !document.fullscreenElement && video.readyState > 1) {
        context.drawImage(video, 0, 0, context.canvas.width, context.canvas.height);
      }
    }, EVERY);
    return () => clearInterval(timer);
  }, [video]);

  return <canvas ref={canvas} className="glow" width={32} height={18} aria-hidden="true" />;
}
