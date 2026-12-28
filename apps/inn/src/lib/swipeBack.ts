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

const hasDrafts = () => window.lazyinnHasDrafts?.() === true;

/** Whether letting go here finishes the swipe. `speed` is in pixels per millisecond. */
export function isFinished(distance: number, speed: number, width: number): boolean {
  if (Math.abs(speed) > FLICK) return speed > 0;
  return distance > width / 2;
}

type Phase = "start" | "move" | "end" | "cancel";

declare global {
  interface Window {
    /** The iPhone app reports its edge gesture here, in pixels and pixels per millisecond. */
    __innSwipeBack?: (phase: Phase, distance: number, speed: number) => void;
  }
}

/**
 * Lets a page follow the finger from an iPhone's left edge. The page it goes back to is drawn below
 * it meanwhile, so letting go early leaves the one on top exactly as it was.
 */
export function installSwipeBack(): () => void {
  let swipe: "dragging" | "plain" | undefined;
  let isSettling = false;

  const layer = (name: "over" | "under") =>
    document.querySelector<HTMLElement>(`[data-layer="${name}"]`);
  // The tab bar belongs to the page below when the one on top has none.
  const below = () =>
    [layer("under"), ...document.querySelectorAll<HTMLElement>("[data-goes-under]")].filter(
      (element) => element !== null,
    );

  const place = (distance: number) => {
    const width = window.innerWidth;
    const share = Math.min(1, Math.max(0, distance / width));
    const over = layer("over");
    if (over) over.style.translate = `${share * width}px`;
    for (const element of below()) {
      element.style.translate = `${-(1 - share) * UNDER_SHARE * width}px`;
      element.style.opacity = String(0.6 + 0.4 * share);
    }
  };

  const clear = () => {
    for (const element of [layer("over"), ...below()]) {
      element?.style.removeProperty("translate");
      element?.style.removeProperty("opacity");
    }
  };

  const settle = async (from: number, isBack: boolean) => {
    isSettling = true;
    const width = window.innerWidth;
    const left = isBack ? 1 - from / width : from / width;
    const { duration, easing } = timing("leave");
    const options = { duration: Math.max(120, duration * left), easing, fill: "forwards" } as const;
    const moves: Animation[] = [];
    const over = layer("over");
    if (over) moves.push(over.animate({ translate: isBack ? `${width}px` : "0px" }, options));
    for (const element of below()) {
      moves.push(
        element.animate(
          isBack
            ? { translate: "0px", opacity: 1 }
            : { translate: `${-UNDER_SHARE * width}px`, opacity: 0.6 },
          options,
        ),
      );
    }
    await Promise.allSettled(moves.map((move) => move.finished));
    clear();
    if (isBack) await leaveBySwipe();
    else swipeLayers.drop();
    for (const move of moves) move.cancel();
    clear();
    isSettling = false;
  };

  const start = () => {
    if (isSettling) return;
    const from = parsePlace(window.location.hash);
    const target = backFrom(from);
    const hasOnTop = isCovered();
    // There is nothing below a main page.
    if (!target && !hasOnTop) return;
    // What lies on top closes, and unsaved changes are asked about, once the finger is up.
    const isWide = window.matchMedia("(min-width: 768px)").matches;
    const isTalking = from.tab === "story" && from.rest[1] === "voice";
    const isPlain = hasOnTop || isWide || isTalking || hasDrafts();
    swipe = isPlain ? "plain" : "dragging";
    if (target && !isPlain) swipeLayers.show(target);
  };

  const finish = (distance: number, isBack: boolean) => {
    const done = swipe;
    swipe = undefined;
    if (done === "plain") {
      if (isBack) handleNativeBack();
    } else if (isBack && hasDrafts()) {
      // Something was typed, or dictated, while the finger moved.
      void settle(distance, false).then(handleNativeBack);
    } else {
      void settle(distance, isBack);
    }
  };

  const onSwipe: Window["__innSwipeBack"] = (phase, reported, speed) => {
    const distance = Math.max(0, reported);
    if (phase === "start") start();
    if (!swipe) return;
    if (phase === "start" || phase === "move") {
      if (swipe === "dragging") place(distance);
    } else {
      finish(distance, phase === "end" && isFinished(distance, speed, window.innerWidth));
    }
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
