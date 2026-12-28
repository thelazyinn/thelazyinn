import type { PictureSize } from "@thelazyinn/core";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { ask, usePicture } from "../../lib/engine";

export const RATIO: Record<PictureSize, number> = { square: 1, portrait: 2 / 3, landscape: 3 / 2 };

const MAX_HEIGHT = "var(--inn-picture-h, min(50dvh, 24rem))";

/** A box of the given shape that is never taller than the layout allows. */
export const pictureBox = (ratio: number): CSSProperties => ({
  aspectRatio: ratio,
  width: `min(100%, calc(${MAX_HEIGHT} * ${ratio}))`,
});

const REVEAL_MS = 1400;
const FRAME_MS = 70;

type Props = {
  faces: readonly string[];
  size: PictureSize;
  /** A finished picture to dissolve into. */
  reveal?: string;
  onRevealed?: () => void;
  children?: ReactNode;
};

/** A churning mosaic made from the people's pictures while a picture is being made. */
export function Mosaic({ faces, size, reveal, onRevealed, children }: Props) {
  const ratio = RATIO[size];
  const cols = ratio >= 1 ? 22 : 15;
  const rows = Math.round(cols / ratio);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  const sources = useRef<Uint8ClampedArray[]>([]);
  const revealedAt = useRef<number | undefined>(undefined);
  const done = useRef(onRevealed);
  done.current = onRevealed;
  const revealUrl = usePicture(reveal);
  const facesKey = faces.join(",");

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let isLive = true;
    const theme = themeSource(element, cols, rows);
    sources.current = theme ? [theme] : [];
    void Promise.all(
      facesKey
        .split(",")
        .filter(Boolean)
        .slice(0, 4)
        .map((hash) => faceSource(hash, cols, rows).catch(() => undefined)),
    ).then((loaded) => {
      if (!isLive) return;
      const found = loaded.filter((one) => one !== undefined);
      if (found.length) sources.current = theme ? [...found, theme] : found;
    });
    return () => {
      isLive = false;
    };
  }, [facesKey, cols, rows]);

  useEffect(() => {
    if (revealUrl) revealedAt.current = performance.now();
  }, [revealUrl]);

  useEffect(() => {
    const element = canvas.current;
    const halo = glow.current;
    const context = element?.getContext("2d");
    const haloContext = halo?.getContext("2d");
    if (!element || !context || !halo || !haloContext) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const image = context.createImageData(cols, rows);
    const seeds = Array.from({ length: cols * rows }, (_, index) => noise(index, 7.13));
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < FRAME_MS) return;
      last = now;
      const t = still ? 0 : now / 1000;
      const started = revealedAt.current;
      const progress = started === undefined ? 0 : (now - started) / REVEAL_MS;
      if (started !== undefined && (still || progress >= 1)) {
        cancelAnimationFrame(frame);
        context.clearRect(0, 0, cols, rows);
        done.current?.();
        return;
      }
      paint(image.data, sources.current, seeds, cols, rows, t, progress);
      context.putImageData(image, 0, 0);
      haloContext.clearRect(0, 0, cols, rows);
      haloContext.globalAlpha = 1 - Math.min(1, progress);
      haloContext.drawImage(element, 0, 0);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [cols, rows]);

  return (
    <div className="relative" style={pictureBox(ratio)}>
      <canvas
        ref={glow}
        width={cols}
        height={rows}
        aria-hidden
        className="absolute -inset-3 size-[calc(100%+1.5rem)] opacity-60 blur-2xl"
      />
      <div className="relative size-full overflow-hidden rounded-card border border-hairline bg-surface">
        {revealUrl && (
          <img src={revealUrl} alt="" className="absolute inset-0 size-full object-cover" />
        )}
        <canvas
          ref={canvas}
          width={cols}
          height={rows}
          aria-hidden
          className="absolute inset-0 size-full [image-rendering:pixelated]"
        />
        {children}
      </div>
    </div>
  );
}

/** One frame: each cell drifts between the sources, fades in and out, and clears as the picture is revealed. */
function paint(
  out: Uint8ClampedArray,
  sources: readonly Uint8ClampedArray[],
  seeds: readonly number[],
  cols: number,
  rows: number,
  t: number,
  reveal: number,
) {
  const count = sources.length;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const cell = y * cols + x;
      const seed = seeds[cell] ?? 0;
      const at = cell * 4;
      const cleared = reveal > 0 && reveal > seed * 0.8 + distance(x, y, cols, rows) * 0.2;
      if (count === 0 || cleared) {
        out[at + 3] = 0;
        continue;
      }
      const wave =
        (Math.sin(x * 0.55 + t * 1.3) +
          Math.sin(y * 0.45 - t * 0.9) +
          Math.sin((x + y) * 0.3 + t * 0.7)) /
          6 +
        0.5;
      const step = Math.floor(t * 5 + seed * 13);
      const flicker = noise(cell, step);
      const blend = wave * (count - 1);
      const from = sources[Math.floor(blend)] as Uint8ClampedArray;
      const to = sources[Math.min(count - 1, Math.floor(blend) + 1)] as Uint8ClampedArray;
      const mix = blend - Math.floor(blend);
      const shift = (Math.floor(wave * 3) + step) % 3 === 0 ? 1 : 0;
      const source = ((y * cols + ((x + shift) % cols)) * 4) as number;
      const edge = reveal > 0 ? 1.35 : 1;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = (from[source + channel] ?? 0) * (1 - mix) + (to[source + channel] ?? 0) * mix;
        out[at + channel] = Math.min(255, value * (0.82 + flicker * 0.3) * edge);
      }
      out[at + 3] = 150 + flicker * 105;
    }
  }
}

const distance = (x: number, y: number, cols: number, rows: number) =>
  Math.hypot(x / cols - 0.5, y / rows - 0.5) * 1.4;

/** A steady random number in 0..1 for a cell and a step. */
function noise(cell: number, step: number): number {
  const value = Math.sin(cell * 12.9898 + step * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/** A person's picture, shrunk to the grid and cropped to fill it. */
async function faceSource(hash: string, cols: number, rows: number) {
  const blob = await ask("files.get", { hash });
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(cols, rows);
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const scale = Math.max(cols / bitmap.width, rows / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (cols - width) / 2, (rows - height) / 4, width, height);
  bitmap.close();
  return context.getImageData(0, 0, cols, rows).data;
}

/** A soft gradient in the theme's colours, so the mosaic works without pictures. */
function themeSource(element: HTMLElement, cols: number, rows: number) {
  const style = getComputedStyle(element);
  const colour = (name: string) => style.getPropertyValue(name).trim() || "#888";
  const canvas = new OffscreenCanvas(cols, rows);
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const gradient = context.createLinearGradient(0, 0, cols, rows);
  gradient.addColorStop(0, colour("--inn-primary"));
  gradient.addColorStop(0.5, colour("--inn-accent"));
  gradient.addColorStop(1, colour("--inn-dialogue"));
  context.fillStyle = gradient;
  context.fillRect(0, 0, cols, rows);
  return context.getImageData(0, 0, cols, rows).data;
}
