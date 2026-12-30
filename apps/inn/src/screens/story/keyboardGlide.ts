import { type RefObject, useEffect } from "react";
import { isHandheld } from "../../lib/sizes";

declare global {
  interface Window {
    /**
     * The iPhone app calls it before the keyboard moves. `covers` is the height it will take from
     * the page. On true, the page keeps its old height until the keyboard is there.
     */
    __innKeyboard?: (covers: number, ms: number) => boolean;
  }
}

/** Less than this is a browser bar, not a keyboard. */
const KEYBOARD = 120;
/** The room under the box while the keyboard is open, as in Composer. */
const ABOVE_KEYBOARD = 12;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** Close to the curve of the iPhone's keyboard. */
const IPHONE = "cubic-bezier(0.38, 0.7, 0.125, 1)";
const MOVE = { duration: 240, easing: EASE };

const slide = (
  element: Element | null | undefined,
  from: number,
  move: KeyframeAnimationOptions = MOVE,
) =>
  Math.abs(from) >= 1 && element?.animate({ transform: [`translateY(${from}px)`, "none"] }, move);

const isStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const top = (element: Element | null | undefined) => element?.getBoundingClientRect().top ?? 0;
const bottom = (element: Element | null | undefined) =>
  element?.getBoundingClientRect().bottom ?? 0;

/**
 * Moves the message box and the story along with the keyboard, while the top bar stays.
 *
 * Android gives the page its new height at once, and only then slides the keyboard. The box comes
 * up only the last part of its way, since it can't be seen below the page.
 *
 * The iPhone app says beforehand what the keyboard will do. When it opens, both go up first and
 * the page gets shorter after that, so they can be seen all the way.
 */
export function useKeyboardGlide(
  stage: RefObject<HTMLElement | null>,
  box: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    let height = window.innerHeight;
    let width = window.innerWidth;
    let scrolled = 0;
    /** Where both were drawn when the iPhone's keyboard began to move. */
    let before: { box: number; story: number; ms: number } | null = null;
    let rising: Animation[] = [];
    let isAtEnd = false;
    /** Where the bottom of the box is once it has gone up. */
    let risen = 0;
    const story = () => stage.current?.querySelector('[role="log"]');
    const field = () => box.current?.querySelector(".inn-composer") ?? box.current;
    const drop = () => {
      for (const animation of rising.splice(0)) animation.cancel();
    };
    const onScroll = ({ target }: Event) => {
      if (target instanceof Element && target === story()?.parentElement) {
        scrolled = target.scrollTop;
      }
    };

    const onKeyboard = (covers: number, ms: number) => {
      const content = story();
      const list = content?.parentElement;
      const wrap = box.current;
      before = null;
      if (!content || !list || !wrap || !isHandheld() || isStill()) return false;
      if (covers === 0) {
        before = { box: bottom(field()), story: top(content), ms };
        drop();
        return false;
      }
      if (covers < KEYBOARD || !wrap.contains(document.activeElement) || rising.length > 0) {
        return false;
      }
      const spare = list.scrollHeight - list.clientHeight;
      isAtEnd = spare - list.scrollTop < 40;
      const move = { duration: ms, easing: IPHONE, fill: "forwards" } as const;
      const up = (element: Element, by: number) =>
        element.animate({ transform: ["none", `translateY(${-by}px)`] }, move);
      // A short story only goes up by what the keyboard would cover of it.
      const empty = list.clientHeight - content.getBoundingClientRect().height;
      // Above the keyboard, the box needs no room for the thin line at the bottom of the phone.
      const line = bottom(wrap) - bottom(field()) - ABOVE_KEYBOARD;
      const way = covers - Math.max(0, line);
      risen = bottom(field()) - way;
      rising = [up(wrap, way)];
      if (isAtEnd) rising.push(up(content, Math.max(0, way - Math.max(0, empty))));
      return true;
    };

    const onResize = () => {
      const grown = window.innerHeight - height;
      const isTurned = window.innerWidth !== width;
      height = window.innerHeight;
      width = window.innerWidth;
      const content = story();
      const list = content?.parentElement;
      if (rising.length > 0) {
        drop();
        if (list && isAtEnd) list.scrollTop = list.scrollHeight;
        if (!isTurned) slide(box.current, risen - bottom(field()));
        return;
      }
      const from = before;
      before = null;
      if (isTurned || Math.abs(grown) < KEYBOARD || !isHandheld() || isStill()) return;
      if (from) {
        const move = { duration: from.ms, easing: IPHONE };
        slide(box.current, from.box - bottom(field()), move);
        slide(content, from.story - top(content), move);
        return;
      }
      slide(box.current, Math.min(72, -grown));
      // A story at its end is scrolled back by as much as it can be, which is less in a short one.
      if (grown > 0 && list) slide(content, list.scrollTop - scrolled);
    };
    window.__innKeyboard = onKeyboard;
    window.addEventListener("resize", onResize);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      drop();
      if (window.__innKeyboard === onKeyboard) delete window.__innKeyboard;
      window.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [stage, box]);
}
