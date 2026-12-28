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
const CORNER_PX = 32;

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
    /**
     * The Android app reports its back gesture here. `progress` runs from 0 to 1, `side` is 1 from
     * the left edge and -1 from the right. Android decides when it is finished, and then calls
     * `__innHandleBack`, as it does for the back button.
     */
    __innBackGesture?: (phase: "start" | "move" | "cancel", progress: number, side: number) => void;
  }
}

type Styles = Partial<
  Record<"translate" | "scale" | "opacity" | "borderRadius" | "overflow" | "filter", string>
>;
type Pose = { over: Styles; under: Styles };
/** How the two pages stand: `at` a share of the way back, and once the one on top has `gone`. */
type Look = { at: (share: number) => Pose; gone: () => Pose };

const slide: Look = {
  at: (share) => ({
    over: { translate: `${share * window.innerWidth}px` },
    under: {
      translate: `${-(1 - share) * UNDER_SHARE * window.innerWidth}px`,
      opacity: String(0.6 + 0.4 * share),
    },
  }),
  gone: () => slide.at(1),
};

/** Android's numbers for a page: down to 90 %, and aside until 8 px are left. `side` is where to. */
export const shrink = (side: number): Look => {
  const aside = () => side * (window.innerWidth / 20 - 8);
  return {
    at: (progress) => {
      // The curve Android asks for, (0, 0, 0, 1).
      const time = Math.cbrt(progress);
      const share = time * time * (3 - 2 * time);
      return {
        over: {
          translate: `${share * aside()}px`,
          scale: String(1 - 0.1 * share),
          opacity: "1",
          borderRadius: `${share * CORNER_PX}px`,
          overflow: "clip",
        },
        // Darker, or two pages of one color would have no edge between them.
        under: { filter: `brightness(${0.7 + 0.1 * share})` },
      };
    },
    gone: () => ({
      over: {
        translate: `${3 * aside()}px`,
        scale: "0.85",
        opacity: "0",
        borderRadius: `${CORNER_PX}px`,
        overflow: "clip",
      },
      under: { filter: "brightness(1)" },
    }),
  };
};

/**
 * Lets the page on top follow a finger. The page it goes back to is drawn below it meanwhile, so
 * letting go early leaves the one on top exactly as it was.
 */
function createSwipe() {
  let swipe: "dragging" | "plain" | undefined;
  let look = slide;
  let isSettling = false;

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
    if (swipe !== "dragging") return;
    for (const [element, styles] of pages(look.at(share))) Object.assign(element.style, styles);
  };
  const clear = () => {
    for (const [element, styles] of pages(look.at(0))) {
      for (const name of Object.keys(styles)) element.style[name as keyof Styles] = "";
    }
  };

  const settle = async (share: number, isBack: boolean) => {
    isSettling = true;
    const { duration, easing } = timing("leave");
    const left = isBack ? 1 - share : share;
    const options = { duration: Math.max(120, duration * left), easing, fill: "forwards" } as const;
    const moves = pages(isBack ? look.gone() : look.at(0)).map(([element, styles]) =>
      element.animate(styles, options),
    );
    await Promise.allSettled(moves.map((move) => move.finished));
    clear();
    if (isBack) await leaveBySwipe();
    else swipeLayers.drop();
    for (const move of moves) move.cancel();
    clear();
    isSettling = false;
  };

  const start = (next: Look) => {
    if (isSettling) return;
    look = next;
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

  const finish = (share: number, isBack: boolean) => {
    const done = swipe;
    swipe = undefined;
    if (!done) return;
    if (done === "plain") {
      if (isBack) handleNativeBack();
    } else if (isBack && hasDrafts()) {
      // Something was typed, or dictated, while the finger moved.
      void settle(share, false).then(handleNativeBack);
    } else {
      void settle(share, isBack);
    }
  };

  return { start, place, finish, state: () => (isSettling ? "settling" : swipe) };
}

/** Lets a page follow the finger from an iPhone's left edge. */
export function installSwipeBack(): () => void {
  const swipe = createSwipe();
  const onSwipe: Window["__innSwipeBack"] = (phase, reported, speed) => {
    const width = window.innerWidth;
    const distance = Math.min(width, Math.max(0, reported));
    if (phase === "start") swipe.start(slide);
    if (phase === "start" || phase === "move") swipe.place(distance / width);
    else swipe.finish(distance / width, phase === "end" && isFinished(distance, speed, width));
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

/** Lets a page shrink under Android's back gesture, from either edge. */
export function installBackGesture(): () => void {
  const swipe = createSwipe();
  let last = 0;
  const onGesture: Window["__innBackGesture"] = (phase, progress, side) => {
    if (phase === "start") swipe.start(shrink(side));
    if (phase === "cancel") {
      swipe.finish(last, false);
    } else {
      last = Math.min(1, Math.max(0, progress));
      swipe.place(last);
    }
  };
  const onBack = (): boolean => {
    const state = swipe.state();
    if (state === undefined) return handleNativeBack();
    if (state !== "settling") swipe.finish(last, true);
    return true;
  };

  window.__innBackGesture = onGesture;
  window.__innHandleBack = onBack;
  return () => {
    if (window.__innBackGesture === onGesture) delete window.__innBackGesture;
    if (window.__innHandleBack === onBack) delete window.__innHandleBack;
  };
}
