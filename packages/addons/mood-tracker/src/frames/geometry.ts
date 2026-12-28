export type Point = { x: number; y: number };

export const WIDTH = 276;
export const HEIGHT = 240;
export const CENTER: Point = { x: WIDTH / 2, y: 120 };
export const RADIUS = 82;
/** The mood map. */
export const MAP = { left: 4, top: 6, right: WIDTH - 4, bottom: HEIGHT - 6 };
/** Keeps a dot at the very edge, and its glow, inside. */
const PAD = 20;

const round = (value: number) => Math.round(value * 10) / 10;

/** The direction of a corner, the first straight up and the rest clockwise. */
export function direction(index: number, count: number): Point {
  const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/** `value` from 0 to 100, from the middle to the corner. */
export function corner(index: number, count: number, value: number, radius = RADIUS): Point {
  const to = direction(index, count);
  const far = (Math.min(100, Math.max(0, value)) / 100) * radius;
  return { x: round(CENTER.x + to.x * far), y: round(CENTER.y + to.y * far) };
}

/** Which value a finger means: how far it is along the corner's own line. */
export function valueAt(point: Point, index: number, count: number): number {
  const to = direction(index, count);
  const along = (point.x - CENTER.x) * to.x + (point.y - CENTER.y) * to.y;
  return Math.round(Math.min(100, Math.max(0, (along / RADIUS) * 100)));
}

const SMALLEST = 8.5;
/** Makes a name fit beside the hexagon: smaller first, and cut short when that isn't enough. */
export function fitted(
  name: string,
  room: number,
  size: number,
  measure: (text: string) => number,
): { text: string; size: number } {
  const wide = measure(name);
  if (wide <= room) return { text: name, size };
  const smaller = Math.max(SMALLEST, Math.floor((size * room * 10) / wide) / 10);
  const fits = (text: string) => (measure(text) * smaller) / size <= room;
  let text = name;
  for (let end = name.length - 1; !fits(text) && end > 0; end -= 1) {
    text = `${name.slice(0, end).trimEnd()}…`;
  }
  return { text, size: smaller };
}

export const outline = (points: readonly Point[]): string =>
  points.map((point) => `${point.x},${point.y}`).join(" ");

/** From -1 to 1 both ways, with pleasant to the right and intense on top. */
export function onMap(mood: Point): Point {
  const middle = { x: (MAP.left + MAP.right) / 2, y: (MAP.top + MAP.bottom) / 2 };
  return {
    x: round(middle.x + mood.x * ((MAP.right - MAP.left) / 2 - PAD)),
    y: round(middle.y - mood.y * ((MAP.bottom - MAP.top) / 2 - PAD)),
  };
}

/** A soft line from one point to the next, as SVG path pieces that can each fade on their own. */
export function curves(points: readonly Point[]): string[] {
  return points.slice(1).map((to, i) => {
    const from = points[i] as Point;
    const before = points[i - 1] ?? from;
    const after = points[i + 2] ?? to;
    const one = { x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 };
    const two = { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 };
    return `M${from.x},${from.y}C${round(one.x)},${round(one.y)} ${round(two.x)},${round(two.y)} ${to.x},${to.y}`;
  });
}

/** A finger that moves less than this only touched a corner. */
const TOUCH = 4;

/**
 * Follows a finger that was put down at `from`, `off` away from the value of its corner. Gives the
 * value it means, or nothing as long as it has only touched.
 */
export function dragFrom(from: Point, off: number) {
  let isDragged = false;
  return (to: Point, value: number): number | undefined => {
    isDragged ||= Math.hypot(to.x - from.x, to.y - from.y) >= TOUCH;
    return isDragged ? Math.min(100, Math.max(0, value - off)) : undefined;
  };
}
