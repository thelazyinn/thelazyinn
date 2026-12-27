import { AnimatePresence, domMax, LazyMotion, MotionConfig, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import type { ReactNode } from "react";
import { cx } from "./controls";

/** Wraps the app in lazy-loaded motion features while respecting prefers-reduced-motion. */
export function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}

/** For anything that slides or settles into place without having been thrown. */
export const settle = { type: "spring", duration: 0.35, bounce: 0 } as const;

/** Shared-element sliding pill indicator for tabs and segmented controls. */
export function SlidingPill({ layoutId, className }: { layoutId: string; className?: string }) {
  return (
    <m.span
      layoutId={layoutId}
      transition={settle}
      className={cx("pointer-events-none absolute inset-0 rounded-[inherit] bg-accent", className)}
      aria-hidden
    />
  );
}

/** Grows and shrinks its content as a fold opens and closes. */
export function Unfold({ isOpen, children }: { isOpen: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <m.div
          initial={{ height: 0, opacity: 0, overflow: "hidden" }}
          animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
          exit={{ height: 0, opacity: 0, overflow: "hidden" }}
          transition={settle}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** A docked side panel that slides its column open and closed. */
export function SidePanel({
  isOpen,
  side,
  children,
}: {
  isOpen: boolean;
  side: "left" | "right";
  children: ReactNode;
}) {
  const isReduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <m.div
          initial={{ width: 0 }}
          animate={{ width: "auto" }}
          exit={{ width: 0 }}
          transition={isReduced ? { duration: 0 } : settle}
          className={cx("flex h-full shrink-0 overflow-hidden", side === "left" && "justify-end")}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** Subtle vertical slide transition when a small counter (like swipe 1 / 3) changes. */
export function SlidingNumber({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cx("inline-block overflow-hidden align-bottom tabular-nums", className)}>
      <m.span
        key={value}
        initial={{ y: -6, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
        className="inline-block"
      >
        {value}
      </m.span>
    </span>
  );
}
