import { AnimatePresence, domMax, LazyMotion, MotionConfig, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { type ReactNode, useState } from "react";
import { isHandheld } from "../lib/sizes";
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

/**
 * The spring of index.css, for anything that slides or settles into place without being thrown.
 * Motion counts to where a spring looks settled, about two thirds of `--inn-time-pop`.
 */
export const settle = {
  type: "spring",
  visualDuration: typeof window !== "undefined" && isHandheld() ? 0.25 : 0.225,
  bounce: 0,
} as const;

/** Appearing and vanishing without a movement, like `--inn-time-fade` of index.css. */
export const fade = {
  duration: typeof window !== "undefined" && isHandheld() ? 0.26 : 0.2,
} as const;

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
  const [shown, setShown] = useState({ value, from: -6 });
  // A higher number comes in from below, as when counting on.
  if (shown.value !== value) setShown({ value, from: value > shown.value ? 6 : -6 });
  return (
    <span className={cx("inline-block overflow-hidden align-bottom tabular-nums", className)}>
      <m.span
        key={value}
        initial={{ y: shown.from, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={settle}
        className="inline-block"
      >
        {value}
      </m.span>
    </span>
  );
}
