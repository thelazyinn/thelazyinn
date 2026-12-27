import { type RefObject, useLayoutEffect, useRef } from "react";

const MOVE = { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

/** Measured from the bottom left corner, which stays where it is while the box grows. */
type Shape = { height: number; parts: Map<HTMLElement, { x: number; y: number }> };

const shapeOf = (box: HTMLElement): Shape => {
  const frame = box.getBoundingClientRect();
  const parts = [...box.querySelectorAll<HTMLElement>("[data-slides]")].map((part) => {
    const { left, top } = part.getBoundingClientRect();
    return [part, { x: left - frame.left, y: top - frame.bottom }] as const;
  });
  return { height: frame.height, parts: new Map(parts) };
};

/**
 * Grows and shrinks the message box, and slides its `data-slides` parts to their new places. The
 * space around the box has its final size from the first frame, so the story is laid out once.
 */
export function useSmoothBox(ref: RefObject<HTMLElement | null>) {
  const last = useRef<Shape>(undefined);
  const moves = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    // A box that still moves goes on from what is on the screen.
    const isMoving = moves.current.some((move) => move.playState === "running");
    const shown = isMoving ? shapeOf(box) : last.current;
    for (const move of moves.current) move.cancel();
    moves.current = [];
    const now = shapeOf(box);
    last.current = now;
    if (!shown || now.height === 0 || shown.height === 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const grown = now.height - shown.height;
    if (Math.abs(grown) < 1) return;
    box.dataset.growing = "";
    const main = box.animate(
      { height: [`${shown.height}px`, `${now.height}px`], marginTop: [`${grown}px`, "0px"] },
      MOVE,
    );
    main.onfinish = () => delete box.dataset.growing;
    moves.current = [main];
    for (const [part, to] of now.parts) {
      const from = shown.parts.get(part);
      if (!from || (from.x === to.x && from.y === to.y)) continue;
      moves.current.push(
        part.animate({ translate: [`${from.x - to.x}px ${from.y - to.y}px`, "0 0"] }, MOVE),
      );
    }
    for (const above of box.parentElement?.children ?? []) {
      if (above === box) break;
      moves.current.push(above.animate({ translate: [`0 ${grown}px`, "0 0"] }, MOVE));
    }
  });
}
