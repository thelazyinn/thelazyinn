import { type RefObject, useEffect } from "react";
import { isHandheld } from "../../lib/sizes";

/** Less than this is a browser bar, not a keyboard. */
const KEYBOARD = 120;
const MOVE = { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

const slide = (element: Element | null | undefined, from: number) =>
  from !== 0 && element?.animate({ transform: [`translateY(${from}px)`, "none"] }, MOVE);

/**
 * Android gives the page its new height at once, and only then slides the keyboard. This moves the
 * message box and the story along with it. The box comes up only the last part of its way, since
 * it can't be seen below the page.
 */
export function useKeyboardGlide(
  stage: RefObject<HTMLElement | null>,
  box: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    let height = window.innerHeight;
    let width = window.innerWidth;
    let scrolled = 0;
    const story = () => stage.current?.querySelector('[role="log"]');
    const onScroll = ({ target }: Event) => {
      if (target instanceof Element && target === story()?.parentElement) {
        scrolled = target.scrollTop;
      }
    };
    const onResize = () => {
      const grown = window.innerHeight - height;
      const isTurned = window.innerWidth !== width;
      height = window.innerHeight;
      width = window.innerWidth;
      if (isTurned || Math.abs(grown) < KEYBOARD || !isHandheld()) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      slide(box.current, Math.min(72, -grown));
      // A story at its end is scrolled back by as much as it can be, which is less in a short one.
      const content = story();
      if (grown > 0 && content?.parentElement) {
        slide(content, content.parentElement.scrollTop - scrolled);
      }
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [stage, box]);
}
