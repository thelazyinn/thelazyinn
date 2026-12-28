export type Box = { top: number; left: number; width: number; height: number };

const GAP = 12;
const EDGE = 12;
const CARD_WIDTH = 352;
/** Room for the clock and the window's own buttons. */
const TOP = 60;

export const grown = ({ top, left, width, height }: Box, by: number): Box => ({
  top: top - by,
  left: left - by,
  width: width + by * 2,
  height: height + by * 2,
});

/** A box on its way from one place to another. `progress` goes from 0 to 1. */
export function between(from: Box, to: Box, progress: number): Box {
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    top: mix(from.top, to.top),
    left: mix(from.left, to.left),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
  };
}

/** Under what a step points at, else above it, else beside it, else at the bottom, over it. */
export function placeCard(
  box: Box | null,
  cardHeight: number,
  screen: { width: number; height: number; bottom: number },
): { top: number; left: number; isCovering: boolean } {
  const width = Math.min(CARD_WIDTH, screen.width - EDGE * 2);
  const lowest = Math.max(TOP, screen.height - screen.bottom - cardHeight);
  const middle = box ? box.left + box.width / 2 : screen.width / 2;
  const left = Math.min(Math.max(EDGE, middle - width / 2), screen.width - EDGE - width);
  if (!box) return { top: lowest, left, isCovering: false };
  const under = box.top + box.height + GAP;
  if (under <= lowest) return { top: Math.max(TOP, under), left, isCovering: false };
  const above = box.top - GAP - cardHeight;
  if (above >= TOP && above <= lowest) return { top: above, left, isCovering: false };
  const isInSight = box.top >= 0 && box.top + box.height <= screen.height;
  const before = box.left - GAP - width;
  const after = box.left + box.width + GAP;
  const side = before >= 0 ? before : after + width <= screen.width - EDGE ? after : undefined;
  if (isInSight && side !== undefined) {
    const level = box.top + box.height / 2 - cardHeight / 2;
    return { top: Math.min(Math.max(TOP, level), lowest), left: side, isCovering: false };
  }
  return { top: lowest, left, isCovering: true };
}
