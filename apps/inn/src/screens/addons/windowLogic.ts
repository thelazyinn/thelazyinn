export type Rect = { x: number; y: number; width: number; height: number };

const MARGIN = 8;

/** Keeps a window wholly inside the app, so its close button can always be reached. */
export function fitRect(rect: Rect, app: { width: number; height: number }): Rect {
  const width = Math.min(rect.width, app.width - 2 * MARGIN);
  const height = Math.min(rect.height, app.height - 2 * MARGIN);
  return {
    x: Math.max(MARGIN, Math.min(app.width - width - MARGIN, rect.x)),
    y: Math.max(MARGIN, Math.min(app.height - height - MARGIN, rect.y)),
    width,
    height,
  };
}

/** Beside the chat there must be room for the chat itself, the docked windows and the details. */
export const ROOM_FOR_DOCK_AND_DETAILS = 1080;

export type Side = "left" | "right";
/** Where a window stands beside the story. `y` only says who comes first. */
export type Spot = { side: Side; y: number };
export type Beside = Spot & {
  key: string;
  width: number;
  height: number;
  /** The person pulled it to this width, so it keeps it. */
  isSized?: boolean;
};

const GAP = 16;
const BETWEEN = 12;
const NARROWEST = 240;
const WIDEST = 440;
const LOWEST = 160;
/** The story keeps at least this much. Below it, windows lie over the story instead. */
const STORY = 480;

/** Windows slim down to the empty space beside the story, when it's wide enough to hold one. */
function sideWidth(windows: readonly Beside[], empty: number): number {
  const most = empty >= NARROWEST ? Math.min(WIDEST, empty) : WIDEST;
  return Math.max(
    0,
    ...windows.map((one) => Math.max(NARROWEST, Math.min(one.isSized ? WIDEST : most, one.width))),
  );
}

/**
 * Stacks one side from the top. When they're too tall together, each gives up the same share, and
 * when that isn't enough they overlap, with every title still in sight.
 */
function stack(windows: readonly Beside[], area: Rect): Map<string, Rect> {
  const space = area.height - 2 * GAP - BETWEEN * (windows.length - 1);
  const wanted = windows.reduce((sum, { height }) => sum + height, 0);
  const share = Math.min(1, space / Math.max(1, wanted));
  const heights = windows.map(({ height }) => Math.max(LOWEST, Math.floor(height * share)));
  const isTight = heights.reduce((sum, height) => sum + height, 0) > space;
  const step = (area.height - 2 * GAP - LOWEST) / Math.max(1, windows.length - 1);
  const rects = new Map<string, Rect>();
  let y = area.y + GAP;
  windows.forEach(({ key }, index) => {
    const height = isTight ? LOWEST : (heights[index] ?? LOWEST);
    rects.set(key, { x: area.x, y: Math.round(y), width: area.width, height });
    y += isTight ? Math.min(step, LOWEST + BETWEEN) : height + BETWEEN;
  });
  return rects;
}

/**
 * Puts windows in the empty space beside the story. Where that space is too narrow the story moves
 * over by `room`, as long as it stays wide enough to read.
 */
export function placeBeside(
  stage: Rect,
  columnWidth: number,
  windows: readonly Beside[],
): { rects: Map<string, Rect>; room: { left: number; right: number } } {
  const on = (side: Side) =>
    windows.filter((one) => one.side === side).toSorted((a, b) => a.y - b.y);
  const sides = { left: on("left"), right: on("right") };
  const gutter = (stage.width - Math.min(columnWidth, stage.width)) / 2;
  let left = sideWidth(sides.left, gutter - 2 * GAP);
  let right = sideWidth(sides.right, gutter - 2 * GAP);
  const taken = (width: number) => (width > 0 ? width + 2 * GAP : 0);
  const fits = () => stage.width - taken(left) - taken(right) >= STORY;
  if (!fits()) {
    left = Math.min(left, NARROWEST);
    right = Math.min(right, NARROWEST);
  }
  const isClear = taken(left) <= gutter && taken(right) <= gutter;
  const room =
    isClear || !fits() ? { left: 0, right: 0 } : { left: taken(left), right: taken(right) };
  return {
    rects: new Map([
      ...stack(sides.left, { ...stage, x: stage.x + GAP, width: left }),
      ...stack(sides.right, { ...stage, x: stage.x + stage.width - GAP - right, width: right }),
    ]),
    room,
  };
}

/** A new window goes on the right, until the ones there would have to shrink for it. */
export function sideForNew(stage: Rect, height: number, windows: readonly Beside[]): Side {
  const right = windows.filter((one) => one.side === "right");
  if (right.length === 0) return "right";
  const used = right.reduce((sum, one) => sum + one.height + BETWEEN, 2 * GAP);
  return used + height <= stage.height ? "right" : "left";
}

/** The side a dragged window would join: it reaches that edge, or lies wholly beside the words. */
export function sideUnder(rect: Rect, stage: Rect, columnWidth: number): Side | null {
  const gutter = (stage.width - Math.min(columnWidth, stage.width)) / 2;
  const right = stage.x + stage.width;
  if (rect.x + rect.width >= right - GAP / 2 || rect.x >= right - gutter) return "right";
  if (rect.x <= stage.x + GAP / 2 || rect.x + rect.width <= stage.x + gutter) return "left";
  return null;
}
