import type { Face } from "./stageLight";

const SIZE = 512;
const SAMPLE = 28;
type Colour = readonly [number, number, number];

/** Hue from 0 to 1, how colourful, and how bright. */
function measure(red: number, green: number, blue: number) {
  const most = Math.max(red, green, blue);
  const least = Math.min(red, green, blue);
  const range = most - least;
  if (range === 0) return { hue: 0, strength: 0, bright: most };
  const turn =
    most === red
      ? ((green - blue) / range + 6) % 6
      : most === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4;
  return { hue: turn / 6, strength: range / most, bright: most };
}

/** A colour of light, bright enough to glow. */
const lightOf = (hue: number, strength: number): Colour => {
  const channel = (at: number) => {
    const k = (at + hue * 12) % 12;
    const lift = 0.62;
    return lift - strength * Math.min(lift, 1 - lift) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
};

/** The two colours that a picture is most about, as light. Null when it has none to speak of. */
export function coloursOf(pixels: Uint8ClampedArray): readonly [Colour, Colour] | null {
  const bins = Array.from({ length: 18 }, () => ({ weight: 0, x: 0, y: 0, strength: 0 }));
  for (let at = 0; at < pixels.length; at += 4) {
    const [red = 0, green = 0, blue = 0] = pixels.subarray(at, at + 3);
    const { hue, strength, bright } = measure(red / 255, green / 255, blue / 255);
    // Dark and washed-out places say little about a picture's colour.
    const weight = strength ** 1.4 * bright;
    const bin = bins[Math.min(17, Math.floor(hue * 18))];
    if (!bin || bright < 0.12) continue;
    bin.weight += weight;
    bin.x += Math.cos(hue * Math.PI * 2) * weight;
    bin.y += Math.sin(hue * Math.PI * 2) * weight;
    bin.strength += strength * weight;
  }
  const best = [...bins].sort((a, b) => b.weight - a.weight);
  const [first] = best;
  if (!first || first.weight < (pixels.length / 4) * 0.02) return null;
  const read = ({ x, y, strength, weight }: (typeof bins)[number]) => ({
    hue: (Math.atan2(y, x) / (Math.PI * 2) + 1) % 1,
    strength: Math.min(0.92, 0.45 + (strength / weight) * 0.6),
  });
  const main = read(first);
  const apart = (hue: number) => {
    const gap = Math.abs(hue - main.hue);
    return Math.min(gap, 1 - gap);
  };
  const second = best
    .slice(1, 8)
    .filter(({ weight }) => weight > first.weight * 0.12)
    .map(read)
    .find(({ hue }) => apart(hue) > 0.09);
  const other = second ?? { hue: (main.hue + 0.93) % 1, strength: main.strength };
  return [lightOf(main.hue, main.strength), lightOf(other.hue, other.strength)];
}

const loadPicture = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const picture = new Image();
    picture.onload = () => resolve(picture);
    picture.onerror = () => reject(new Error("The picture can't be read"));
    picture.src = url;
  });

/** Someone's picture as a round window shows it, with the colours of their light. */
export async function faceOf(
  { name, url }: { name: string; url: string | undefined },
  fallback: readonly [Colour, Colour],
): Promise<Face> {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return { picture: canvas, colours: fallback };
  const picture = url ? await loadPicture(url).catch(() => undefined) : undefined;
  const css = ([red, green, blue]: Colour, dim: number) =>
    `rgb(${[red, green, blue].map((part) => Math.round(part * dim * 255)).join(" ")})`;
  if (!picture) {
    const ground = context.createRadialGradient(
      SIZE / 2,
      SIZE * 0.3,
      0,
      SIZE / 2,
      SIZE / 2,
      SIZE * 0.7,
    );
    ground.addColorStop(0, css(fallback[0], 0.5));
    ground.addColorStop(1, css(fallback[1], 0.12));
    context.fillStyle = ground;
    context.fillRect(0, 0, SIZE, SIZE);
    const family = getComputedStyle(document.documentElement).getPropertyValue("--inn-reading");
    context.font = `500 ${SIZE * 0.46}px ${family || "serif"}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgb(255 250 240 / 0.92)";
    context.fillText([...name.trim()][0]?.toUpperCase() ?? "?", SIZE / 2, SIZE * 0.53);
    return { picture: canvas, colours: fallback };
  }
  // Portraits are tall, and the face is near the top.
  const side = Math.min(picture.naturalWidth, picture.naturalHeight);
  const left = (picture.naturalWidth - side) / 2;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, left, 0, side, side, 0, 0, SIZE, SIZE);
  const small = document.createElement("canvas");
  small.width = SAMPLE;
  small.height = SAMPLE;
  const reader = small.getContext("2d", { willReadFrequently: true });
  reader?.drawImage(canvas, 0, 0, SAMPLE, SAMPLE);
  const pixels = reader?.getImageData(0, 0, SAMPLE, SAMPLE).data;
  return { picture: canvas, colours: (pixels && coloursOf(pixels)) ?? fallback };
}
