import type { WaveLook } from "@thelazyinn/core";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useSettings } from "../../lib/settings";
import { cx } from "../../ui/controls";
import { lights } from "./lightWave";

/** How strong the voice is in each ribbon's range, low to high, 0 to 1. */
export type Bands = Float32Array;
export const BANDS = 3;

type Ribbon = {
  band: number;
  /** Waves across the strip, how fast they travel, and how far apart the two edges run. */
  waves: number;
  speed: number;
  twist: number;
  height: number;
  alpha: number;
  from: string;
  to: string;
};
const RIBBONS: readonly Ribbon[] = [
  { band: 0, waves: 1.1, speed: 0.9, twist: 1.5, height: 1, alpha: 0.2, from: "a", to: "b" },
  { band: 1, waves: 1.7, speed: -1.3, twist: 1.1, height: 0.82, alpha: 0.3, from: "b", to: "a" },
  { band: 0, waves: 1.4, speed: 1.7, twist: 0.7, height: 0.66, alpha: 0.45, from: "a", to: "b" },
  { band: 2, waves: 2.5, speed: -2.3, twist: 0.5, height: 0.5, alpha: 0.6, from: "b", to: "a" },
];
const STEP = 3;
const IDLE = { waiting: 0.2, live: 0.07, still: 0.03 };

/** Draws one look of the wave. */
export type Painter = {
  /** Two colours of the theme, and the one behind the drawing. */
  colour: (a: string, b: string, ground: string) => void;
  /** The size is in CSS pixels. */
  paint: (frame: { width: number; height: number; time: number; levels: Bands }) => void;
  end: () => void;
};

function ribbons(canvas: HTMLCanvasElement): Painter | null {
  const context = canvas.getContext("2d");
  if (!context) return null;
  let colours: Record<string, string> = {};
  return {
    colour(a, b) {
      colours = { a, b };
    },
    paint({ width, height, time, levels }) {
      const scale = canvas.width / width;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const middle = height / 2;
      const level = (ribbon: Ribbon) => (levels[ribbon.band] ?? 0) * ribbon.height * (middle - 2);
      /** Tapers to nothing at both ends, so a ribbon has no cut edge. */
      const taper = (x: number) => Math.sin((Math.PI * x) / width) ** 1.6;
      /** Three slow drifts that never line up again, so the ribbons don't seem to loop. */
      const drift = (x: number, shift: number) =>
        0.8 * Math.sin(time * 0.31 + (x / width) * 2.1 + shift * 2) +
        0.5 * Math.sin(time * 0.173 - (x / width) * 3.7 + shift) +
        0.35 * Math.sin(time * 0.47 + (x / width) * 5.3);
      const edge = (ribbon: Ribbon, x: number, shift: number) =>
        middle +
        level(ribbon) *
          taper(x) *
          Math.sin(
            (x / width) * ribbon.waves * Math.PI * 2 +
              time * ribbon.speed * 0.8 +
              shift +
              drift(x, shift),
          ) *
          (0.78 + 0.22 * Math.sin((x / width) * 3 - time * 0.6 + shift));

      context.clearRect(0, 0, width, height);
      for (const ribbon of RIBBONS) {
        const colour = context.createLinearGradient(0, 0, width, 0);
        colour.addColorStop(0, colours[ribbon.from] || "#888");
        colour.addColorStop(1, colours[ribbon.to] || "#888");
        const phase = ribbon.waves * 2;
        context.beginPath();
        context.moveTo(0, middle);
        for (let x = 0; x <= width; x += STEP) context.lineTo(x, edge(ribbon, x, phase));
        for (let x = width; x >= 0; x -= STEP) {
          context.lineTo(x, edge(ribbon, x, phase + ribbon.twist));
        }
        context.closePath();
        context.globalAlpha = ribbon.alpha;
        context.fillStyle = colour;
        context.fill();
        context.beginPath();
        context.moveTo(0, middle);
        for (let x = 0; x <= width; x += STEP) context.lineTo(x, edge(ribbon, x, phase));
        context.globalAlpha = Math.min(1, ribbon.alpha + 0.3);
        context.lineWidth = 1.25;
        context.strokeStyle = colour;
        context.stroke();
      }
    },
    end() {},
  };
}

/** How fast each look follows a voice, up and down. */
const PACE: Record<WaveLook, { rise: number; settle: number }> = {
  ribbons: { rise: 18, settle: 5 },
  glow: { rise: 9, settle: 2.4 },
  silk: { rise: 8, settle: 2.6 },
  prism: { rise: 15, settle: 4.5 },
};

let canShine: boolean | undefined;
const watchers = new Set<() => void>();
const watchShine = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};
function checkShine(): boolean {
  canShine ??= document.createElement("canvas").getContext("webgl") !== null;
  return canShine;
}
/** From now on everything shows ribbons, which need no graphics chip. */
function stopShining() {
  canShine = false;
  for (const watcher of watchers) watcher();
}

function useLook(wanted?: WaveLook): WaveLook {
  const chosen = useSettings()?.waveLook ?? "ribbons";
  const isPossible = useSyncExternalStore(watchShine, checkShine);
  const look = wanted ?? chosen;
  return isPossible && look in PACE ? look : "ribbons";
}

type Props = {
  mode: "waiting" | "live" | "still";
  /** Fills in the strength of the voice. Called for every frame while live. */
  read: (out: Bands) => void;
  className?: string;
  /** Shows this look whatever is chosen in Settings. */
  look?: WaveLook;
};

/** A strip that moves with a voice. The glow has no strip: it only leaves the space free. */
export function VoiceWave({ look: wanted, className, ...props }: Props) {
  const look = useLook(wanted);
  if (look === "glow") return <span aria-hidden className={className} />;
  // A canvas keeps its first kind of drawing for good, so each look gets one of its own.
  return <Wave key={look} look={look} className={className} {...props} />;
}

/**
 * The glow, along the bottom of the nearest positioned box and behind what is in it. Shows
 * nothing when another look is chosen.
 */
export function VoiceGlow({
  look: wanted,
  isOn = true,
  className,
  ...props
}: Props & { isOn?: boolean }) {
  const look = useLook(wanted);
  return (
    <AnimatePresence>
      {isOn && look === "glow" && (
        <m.span
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5 }}
          className={cx(
            "pointer-events-none absolute inset-0 -z-10 flex items-end overflow-hidden rounded-[inherit]",
            className,
          )}
        >
          <Wave look="glow" className="h-full max-h-36 w-full" {...props} />
        </m.span>
      )}
    </AnimatePresence>
  );
}

function Wave({ look, mode, read, className }: Props & { look: WaveLook }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ mode, read });
  now.current = { mode, read };

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const fail = () => {
      if (look !== "ribbons") stopShining();
    };
    const painter = look === "ribbons" ? ribbons(element) : lights(element, look);
    if (!painter) {
      fail();
      return;
    }
    element.addEventListener("webglcontextlost", fail);
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wanted: Bands = new Float32Array(BANDS);
    const shown: Bands = new Float32Array(BANDS);
    let width = 0;
    let height = 0;
    let sinceColours = Number.NEGATIVE_INFINITY;
    const watch = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const scale = Math.min(devicePixelRatio, 2);
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
    });
    watch.observe(element);

    const pace = PACE[look];
    let frame = 0;
    let last = 0;
    let time = 0;
    const draw = (at: number) => {
      frame = requestAnimationFrame(draw);
      const passed = Math.min(0.05, (at - last) / 1000);
      last = at;
      if (width === 0 || height === 0) return;
      if (at - sinceColours > 1000) {
        const style = getComputedStyle(element);
        const colour = (name: string) => style.getPropertyValue(name).trim();
        painter.colour(colour("--inn-primary"), colour("--inn-dialogue"), colour("--inn-bg"));
        sinceColours = at;
      }
      const { mode: doing, read: listen } = now.current;
      if (doing === "live") listen(wanted);
      let loudest = 0;
      for (let band = 0; band < BANDS; band += 1) {
        const breath = doing === "waiting" ? 0.06 * Math.sin(at / 420 + band) : 0;
        const target = IDLE[doing] + breath + (doing === "live" ? (wanted[band] ?? 0) : 0);
        const before = shown[band] ?? 0;
        const pull = 1 - Math.exp(-passed * (target > before ? pace.rise : pace.settle));
        shown[band] = before + (Math.min(1, target) - before) * pull;
        loudest = Math.max(loudest, shown[band] ?? 0);
      }
      if (!isCalm) time += passed * (0.9 + loudest * 1.8);
      painter.paint({ width, height, time, levels: shown });
    };
    frame = requestAnimationFrame(draw);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      element.removeEventListener("webglcontextlost", fail);
      painter.end();
    };
  }, [look]);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className={cx(
        "min-w-0 transition-opacity duration-500",
        mode === "still" && "opacity-50",
        className,
      )}
    />
  );
}

/** A made-up voice, to show a look without any sound. */
export function pretendVoice(out: Bands) {
  const at = performance.now() / 1000;
  const talks = Math.max(0, Math.sin(at * 1.1)) ** 0.5;
  for (let band = 0; band < BANDS; band += 1) {
    out[band] = talks * (0.4 + 0.35 * Math.sin(at * (5 + band * 2.3) + band));
  }
}

/** Splits what an `AnalyserNode` hears into the three ranges that make up a voice. */
export function bandsOf(pitches: Uint8Array, out: Bands) {
  const ranges = [
    [1, 7],
    [7, 20],
    [20, 55],
  ] as const;
  ranges.forEach(([from, to], band) => {
    let sum = 0;
    for (let at = from; at < to; at += 1) sum += pitches[at] ?? 0;
    out[band] = Math.min(1, (sum / (to - from) / 255) ** 1.5 * (1.25 + band * 0.55));
  });
}
