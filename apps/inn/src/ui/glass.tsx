import type { ComponentProps, ReactNode } from "react";
import { isHandheld } from "../lib/sizes";
import { cx } from "./controls";
import { SlidingPill } from "./motion";

/**
 * Frosted glass on phones and tablets: a soft blur with the colors behind showing through. The look
 * is `.inn-glass` in index.css. A computer keeps the `plain` classes.
 */
export function Glass({
  className,
  plain,
  isPanel = false,
  ...rest
}: ComponentProps<"div"> & {
  /** How it looks on a computer. */
  plain?: string;
  /** Holds much to read, so less shows through. */
  isPanel?: boolean;
}) {
  return (
    <div
      {...rest}
      data-panel={isPanel || undefined}
      className={cx("inn-glass", plain, className)}
    />
  );
}

/** Buttons or a title that float over the page in a capsule of their own, on phones and tablets. */
export function Island({
  children,
  isTitle = false,
  className,
}: {
  children: ReactNode;
  /** Holds a name, not buttons. */
  isTitle?: boolean;
  className?: string;
}) {
  if (!isHandheld()) return children;
  return (
    <Glass
      className={cx(
        "flex min-h-11 items-center rounded-full border",
        isTitle ? "min-w-0 gap-2 py-1 pr-4 pl-1.5" : "inn-island shrink-0",
        className,
      )}
    >
      {children}
    </Glass>
  );
}

export type BarTab = { value: string; label: string; icon: ReactNode; href: string };

/** The floating tab bar of phones. */
export function FloatingTabs({ tabs, current }: { tabs: readonly BarTab[]; current: string }) {
  return (
    <Glass className="flex h-16 rounded-full border p-1">
      {tabs.map(({ value, label, icon, href }) => {
        const isCurrent = value === current;
        return (
          <a
            key={value}
            href={href}
            aria-current={isCurrent ? "page" : undefined}
            className={cx(
              "relative isolate flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-tiny font-medium transition-[color,scale] duration-200 ease-out active:scale-92 [&_svg]:size-6",
              isCurrent ? "text-primary [&_svg]:fill-primary/15" : "text-text",
            )}
          >
            {isCurrent && <SlidingPill layoutId="floating-tab" className="-z-10 bg-text/8!" />}
            {icon}
            <span className="max-w-full truncate">{label}</span>
          </a>
        );
      })}
    </Glass>
  );
}
