import { domMax, LazyMotion, MotionConfig } from "motion/react";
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

/** Shared-element sliding pill indicator for segmented controls and tabs. */
export function SlidingPill({ layoutId, className }: { layoutId: string; className?: string }) {
  return (
    <m.span
      layoutId={layoutId}
      transition={{ type: "spring", stiffness: 480, damping: 36, mass: 0.7 }}
      className={cx("pointer-events-none absolute inset-0 rounded-lg bg-accent", className)}
      aria-hidden
    />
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
