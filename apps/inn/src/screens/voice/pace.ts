/** Frames a second in voice mode. More than this heats a phone up during a long talk. */
export const FRAME_RATE = 60;
const STEP = 1000 / FRAME_RATE;
/** Frames never come exactly on time, and a display is rarely exactly at 60. */
const SHAKE = 2;

/** Picks which frames of a faster display to draw on. Takes times in milliseconds. */
export function createPace() {
  let next = Number.NEGATIVE_INFINITY;
  let last = 0;
  let skippedAt = Number.NEGATIVE_INFINITY;
  return {
    isDue(at: number): boolean {
      last = at;
      if (at < next - SHAKE) {
        skippedAt = at;
        return false;
      }
      const late = at - next;
      next = late <= SHAKE || late > STEP ? at + STEP : next + STEP;
      return true;
    },
    /** Whether the display is faster than what is drawn. */
    isFast: () => last - skippedAt < 1000,
  };
}

/**
 * Moves the style sheet's animations and transitions along with the frames that are drawn. The browser would run
 * them at the display's full speed, and combine the whole screen again each time.
 */
export function moveAnimations(room: Element, passed: number, isFast: boolean): void {
  for (const animation of room.getAnimations({ subtree: true })) {
    if (!(animation instanceof CSSAnimation || animation instanceof CSSTransition)) continue;
    const isHeld = animation.playState === "paused";
    if (!isFast) {
      if (isHeld) animation.play();
      continue;
    }
    if (!isHeld) animation.pause();
    const now = Number(animation.currentTime ?? 0) + passed;
    // Whoever waits for it to end would wait forever on one that is held.
    if (now >= Number(animation.effect?.getComputedTiming().endTime)) animation.finish();
    else animation.currentTime = now;
  }
}
