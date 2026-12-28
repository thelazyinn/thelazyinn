const clamp = (n: number) => Math.min(1, Math.max(0, n));
const byte = (n: number) =>
  Math.round(clamp(n) * 255)
    .toString(16)
    .padStart(2, "0");
const hex = (r: number, g: number, b: number) => `#${byte(r)}${byte(g)}${byte(b)}`;

const gamma = (linear: number) =>
  linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;

function fromOklch(lightness: number, chroma: number, degrees: number): string {
  const radians = (degrees * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return hex(
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  );
}

function fromHsl(hue: number, saturation: number, lightness: number): string {
  const k = (n: number) => (n + hue / 30) % 12;
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => lightness - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return hex(channel(0), channel(8), channel(4));
}

/** Numbers of a colour function. A percentage becomes a share of `scale`. */
function numbers(text: string, scale: number[]): number[] | null {
  const parts = text.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const values = parts.slice(0, 3).map((part, index) => {
    const value = Number.parseFloat(part);
    return part.endsWith("%") ? (value / 100) * (scale[index] ?? 1) : value;
  });
  return values.every(Number.isFinite) ? values : null;
}

/** A colour as `#rrggbb` for a colour picker, or null when it can't be read. Transparency is dropped. */
export function toHex(color: string): string | null {
  const text = color.trim().toLowerCase();
  const short = /^#([0-9a-f]{3,4})$/.exec(text);
  if (short?.[1]) {
    const [r = "", g = "", b = ""] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const long = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(text);
  if (long?.[1]) return `#${long[1]}`;
  const call = /^(oklch|rgba?|hsla?)\((.*)\)$/.exec(text);
  if (!call?.[1] || call[2] === undefined) return null;
  const inside = call[2].replace(/deg/g, "");
  if (call[1] === "oklch") {
    const values = numbers(inside, [1, 0.4, 360]);
    return values && fromOklch(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0);
  }
  if (call[1].startsWith("rgb")) {
    const values = numbers(inside, [255, 255, 255]);
    return values && hex(...(values.map((n) => n / 255) as [number, number, number]));
  }
  const values = numbers(inside, [360, 1, 1]);
  if (!values) return null;
  const [h = 0, s = 0, l = 0] = values;
  const share = (n: number) => clamp(n > 1 ? n / 100 : n);
  return fromHsl(((h % 360) + 360) % 360, share(s), share(l));
}

/** `share` of `over`, from 0 to 1, laid over `under`. Both are written as #rrggbb. */
export function mixHex(over: string, under: string, share: number): string {
  const at = (color: string, index: number) =>
    Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  const mix = (index: number) => at(over, index) * share + at(under, index) * (1 - share);
  return hex(mix(0), mix(1), mix(2));
}
