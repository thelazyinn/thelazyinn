import { type TouchEvent, useRef } from "react";

const EDGE_GUARD_PX = 32;
const MIN_SWIPE_PX = 56;
const HORIZONTAL_RATIO = 1.5;

function shouldIgnoreTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [role='slider'], [data-no-tab-swipe]")) {
    return true;
  }
  const scroller = target.closest(".inn-scroll-x");
  if (scroller && scroller.scrollWidth > scroller.clientWidth + 4) {
    return true;
  }
  return false;
}

/**
 * Horizontal swipe between ordered tabs on touch devices. Leaves a 32px guard on both screen
 * edges so Android's system back gesture is never intercepted.
 */
export function useTabSwipe<T extends string>(
  tabs: readonly T[],
  active: T,
  onSelect: (next: T) => void,
) {
  const start = useRef<{ x: number; y: number } | null>(null);

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1 || shouldIgnoreTarget(event.target)) {
      start.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    if (touch.clientX < EDGE_GUARD_PX || touch.clientX > window.innerWidth - EDGE_GUARD_PX) {
      start.current = null;
      return;
    }
    start.current = { x: touch.clientX, y: touch.clientY };
  };

  const onTouchEnd = (event: TouchEvent) => {
    const origin = start.current;
    start.current = null;
    if (!origin || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;
    if (Math.abs(dx) < MIN_SWIPE_PX || Math.abs(dx) <= Math.abs(dy) * HORIZONTAL_RATIO) return;
    const index = tabs.indexOf(active);
    if (index === -1) return;
    const next = tabs[dx < 0 ? index + 1 : index - 1];
    if (next) onSelect(next);
  };

  const onTouchCancel = () => {
    start.current = null;
  };

  return { onTouchStart, onTouchEnd, onTouchCancel };
}
