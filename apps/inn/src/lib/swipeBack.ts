import { timing } from "../ui/timing";
import {
  backFrom,
  handleNativeBack,
  isCovered,
  leaveBySwipe,
  parsePlace,
  swipeLayers,
} from "./nav";

const EDGE_PX = 28;
/** How far the page below starts to the left, as in `inn-page-return`. */
const UNDER_SHARE = 0.28;
const FLICK = 0.45;
const SHORTEST_MS = 120;
/** How much faster than its average a page may start. */
const QUICK_START = 2.25;

const hasDrafts = () => window.lazyinnHasDrafts?.() === true;

/** Whether letting go here finishes the swipe. `speed` is in pixels per millisecond. */
export function isFinished(distance: number, speed: number, width: number): boolean {
  if (Math.abs(speed) > FLICK) return speed > 0;
  return distance > width / 2;
}

/**
 * How a page goes on once the finger lets go: as fast as the finger was, then slower. `speed` is in
 * pixels per millisecond towards where it goes, `left` the pixels still to go.
 */
export function letGo(
  speed: number,
  left: number,
  full: number,
): { duration: number; easing: string } {
  const duration =
    speed > 0 ? Math.min(full, Math.max(SHORTEST_MS, (left * QUICK_START) / speed)) : full;
  const slope = left > 0 ? Math.min(QUICK_START, Math.max(1, (speed * duration) / left)) : 1;
  return { duration, easing: `cubic-bezier(0.32, ${(0.32 * slope).toFixed(3)}, 0.2, 1)` };
}

type Phase = "start" | "move" | "end" | "cancel";

declare global {
  interface Window {
    /** The iPhone app reports its edge gesture here, in pixels and pixels per millisecond. */
    __innSwipeBack?: (phase: Phase, distance: number, speed: number) => void;
    /**
     * The Android app reports its back gesture here. `distance` is in pixels from the edge it came
     * from, left or right. Android decides when it is finished, and then calls `__innHandleBack`,
     * as it does for the back button.
     */
    __innBackGesture?: (phase: "start" | "move" | "cancel", distance: number) => void;
  }
}

type Styles = Partial<Record<"translate" | "opacity", string>>;
type Pose = { over: Styles; under: Styles };

/** Where both pages stand a `share` of the way back. To the left would look like opening a page. */
export function slide(share: number): Pose {
  const width = window.innerWidth;
  return {
    over: { translate: `${share * width}px` },
    under: {
      translate: `${-(1 - share) * UNDER_SHARE * width}px`,
      opacity: String(0.6 + 0.4 * share),
    },
  };
}

/**
 * Lets the page on top follow a finger. The page it goes back to is drawn below it meanwhile, so
 * letting go early leaves the one on top exactly as it was.
 */
function createSwipe() {
  let swipe: "dragging" | "plain" | undefined;
  let settling: Animation[] | undefined;
  /** A finger that came down while a page was still settling, with where it is now. */
  let waiting: number | undefined;

  const pages = (pose: Pose): [HTMLElement, Styles][] => {
    const over = document.querySelector<HTMLElement>('[data-layer="over"]');
    // The tab bar belongs to the page below when the one on top has none.
    const under = document.querySelectorAll<HTMLElement>('[data-layer="under"], [data-goes-under]');
    return [
      ...(over ? [[over, pose.over] as [HTMLElement, Styles]] : []),
      ...[...under].map((element): [HTMLElement, Styles] => [element, pose.under]),
    ];
  };
  const place = (share: number) => {
    if (waiting !== undefined) waiting = share;
    if (swipe !== "dragging") return;
    for (const [element, styles] of pages(slide(share))) Object.assign(element.style, styles);
  };
  const clear = () => {
    for (const [element, styles] of pages(slide(0))) {
      for (const name of Object.keys(styles)) element.style[name as keyof Styles] = "";
    }
  };

  const settle = async (share: number, isBack: boolean, speed: number) => {
    const left = isBack ? 1 - share : share;
    const full = Math.max(SHORTEST_MS, timing("leave").duration * left);
    const options = {
      ...letGo(isBack ? speed : -speed, left * window.innerWidth, full),
      fill: "forwards",
    } as const;
    const moves = pages(slide(isBack ? 1 : 0)).map(([element, styles]) =>
      element.animate(styles, options),
    );
    settling = moves;
    await Promise.allSettled(moves.map((move) => move.finished));
    clear();
    if (isBack) await leaveBySwipe();
    else swipeLayers.drop();
    for (const move of moves) move.cancel();
    clear();
    settling = undefined;
    if (waiting === undefined) return;
    const now = waiting;
    waiting = undefined;
    start();
    place(now);
  };

  const start = () => {
    if (settling) {
      waiting = 0;
      for (const move of settling) move.finish();
      return;
    }
    const here = parsePlace(window.location.hash);
    const target = backFrom(here);
    const hasOnTop = isCovered();
    // There is nothing below a main page.
    if (!target && !hasOnTop) return;
    // What lies on top closes, and unsaved changes are asked about, once the finger is up.
    const isWide = window.matchMedia("(min-width: 768px)").matches;
    const isTalking = here.tab === "story" && here.rest[1] === "voice";
    const isPlain = hasOnTop || isWide || isTalking || hasDrafts();
    swipe = isPlain ? "plain" : "dragging";
    if (target && !isPlain) swipeLayers.show(target);
  };

  const finish = (share: number, isBack: boolean, speed = 0) => {
    waiting = undefined;
    const done = swipe;
    swipe = undefined;
    if (!done) return;
    if (done === "plain") {
      if (isBack) handleNativeBack();
    } else if (isBack && hasDrafts()) {
      // Something was typed, or dictated, while the finger moved.
      void settle(share, false, speed).then(handleNativeBack);
    } else {
      void settle(share, isBack, speed);
    }
  };

  return { start, place, finish, state: () => (settling ? "settling" : swipe) };
}

/** Lets a page follow the finger from an iPhone's left edge. */
export function installSwipeBack(): () => void {
  const swipe = createSwipe();
  const onSwipe: Window["__innSwipeBack"] = (phase, reported, speed) => {
    const width = window.innerWidth;
    const distance = Math.min(width, Math.max(0, reported));
    if (phase === "start") swipe.start();
    if (phase === "start" || phase === "move") swipe.place(distance / width);
    else
      swipe.finish(distance / width, phase === "end" && isFinished(distance, speed, width), speed);
  };

  // An open sheet claims every move for being dragged down, and iOS then gives up its own gesture.
  let startedAt: { clientX: number; clientY: number } | undefined;
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    startedAt =
      event.touches.length === 1 && touch && touch.clientX < EDGE_PX
        ? { clientX: touch.clientX, clientY: touch.clientY }
        : undefined;
  };
  const onTouchMove = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!startedAt || !touch) return;
    const across = Math.abs(touch.clientX - startedAt.clientX);
    if (across >= Math.abs(touch.clientY - startedAt.clientY)) event.stopPropagation();
  };
  const options = { capture: true, passive: true } as const;
  window.addEventListener("touchstart", onTouchStart, options);
  window.addEventListener("touchmove", onTouchMove, options);

  window.__innSwipeBack = onSwipe;
  return () => {
    window.removeEventListener("touchstart", onTouchStart, options);
    window.removeEventListener("touchmove", onTouchMove, options);
    if (window.__innSwipeBack === onSwipe) delete window.__innSwipeBack;
  };
}

/** Lets a page follow Android's back gesture, from either edge. */
export function installBackGesture(): () => void {
  const swipe = createSwipe();
  let last = 0;
  let lastAt = 0;
  let speed = 0;
  const onGesture: Window["__innBackGesture"] = (phase, distance) => {
    if (phase === "start") swipe.start();
    if (phase === "cancel") {
      swipe.finish(last, false, speed);
    } else {
      const share = Math.min(1, Math.max(0, distance / window.innerWidth));
      const now = performance.now();
      if (phase === "start") speed = 0;
      else if (now > lastAt) speed = ((share - last) * window.innerWidth) / (now - lastAt);
      last = share;
      lastAt = now;
      swipe.place(last);
    }
  };
  const onBack = (): boolean => {
    const state = swipe.state();
    if (state === undefined) return handleNativeBack();
    if (state !== "settling") swipe.finish(last, true, speed);
    return true;
  };

  window.__innBackGesture = onGesture;
  window.__innHandleBack = onBack;
  return () => {
    if (window.__innBackGesture === onGesture) delete window.__innBackGesture;
    if (window.__innHandleBack === onBack) delete window.__innHandleBack;
  };
}
