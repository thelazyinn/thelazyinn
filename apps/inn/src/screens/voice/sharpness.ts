/** A frame that takes longer than this is seen as a stutter. */
const SLOW = 0.028;
/** A gap this long is another tab or a single hitch, and says nothing about the graphics chip. */
const AWAY = 0.25;
/** Seconds of slow frames before the light gets softer. */
const ENOUGH = 2;
const STEP = 0.8;
const LEAST = 0.5;

/**
 * Where the graphics chip can't keep up for a while, softer light is better than a stutter. The
 * light gets sharp again once there is room for it.
 */
export function createSharpness() {
  let value = 1;
  let struggled = 0;
  let smooth = 0;
  let falls = 0;
  return {
    /** Takes the seconds since the last frame, and gives the share of full sharpness to draw with. */
    next(gap: number): number {
      if (gap > AWAY) return value;
      if (gap > SLOW) {
        struggled = Math.min(struggled + gap, ENOUGH);
        smooth = 0;
      } else {
        struggled = Math.max(0, struggled - gap);
        smooth += gap;
      }
      if (struggled >= ENOUGH && value * STEP >= LEAST) {
        value *= STEP;
        struggled = 0;
        falls += 1;
      } else if (value < 1 && smooth > 10 * 2 ** falls) {
        value = Math.min(1, value / STEP);
        struggled = 0;
        smooth = 0;
      }
      return value;
    },
  };
}
