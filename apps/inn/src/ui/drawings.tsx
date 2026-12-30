import type { ReactNode } from "react";
import { cx } from "./controls";

/** Lines in the muted text color, warm parts in the accent, and small things in the second one. */
const DRAWINGS = {
  hearth: (
    <>
      <path className="fill-card" d="M22 78V34a6 6 0 0 1 6-6h64a6 6 0 0 1 6 6v44" />
      <path d="M14 28h92M18 78h84" />
      <path d="M38 78V56c0-9 9-14 22-14s22 5 22 14v22" />
      <path
        className="inn-flicker fill-primary/70 stroke-none"
        d="M60 50c7 8 12 12 12 19a12 12 0 0 1-24 0c0-5 4-7 5-11 3 2 4 4 5 6 2-4 3-8 2-14Z"
      />
      <path d="m46 78 28-5M46 73l28 5" />
      <path className="fill-second/60" d="M28 28v-9h10v9Z" />
      <path className="stroke-second" d="M33 19c0-4 4-4 4-8" />
      <path className="fill-second/60" d="M82 28v-6h6v6ZM89 28V17h5v11Z" />
    </>
  ),
  lantern: (
    <>
      <path d="M60 8v8M50 22c0-8 20-8 20 0" />
      <path className="fill-second/60" d="M46 30h28l-5-8H51Z" />
      <path className="fill-card" d="M48 30h24l4 40H44Z" />
      <path
        className="inn-flicker fill-primary/70 stroke-none"
        d="M60 40c5 6 8 9 8 14a8 8 0 0 1-16 0c0-5 5-8 8-14Z"
      />
      <path d="M60 66v4" />
      <path className="fill-second/60" d="M42 70h36v8H42Z" />
      <path className="stroke-primary/70" d="M32 40l-6-3M30 54h-7M88 40l6-3M90 54h7" />
    </>
  ),
  shelf: (
    <>
      <path d="M16 74h88M26 74v8M94 74v8" />
      <path className="fill-card" d="M24 34h11v40H24Z" />
      <path className="fill-primary/55" d="M35 26h13v48H35Z" />
      <path className="fill-card" d="M48 38h10v36H48Z" />
      <path className="fill-second/60" d="m60 35 11-4 14 40-11 4Z" />
      <path d="M38 34h7M38 39h7M27 42h5M51 46h4" />
      <path className="fill-card" d="M88 62h13l-2 12h-9Z" />
      <path className="stroke-second" d="M94 62c0-8-6-8-6-14M94 62c0-9 7-9 7-16" />
    </>
  ),
  signpost: (
    <>
      <path className="fill-card" d="M57 14h6v66h-6Z" />
      <path d="M36 80h48" />
      <path className="fill-primary/55" d="M34 22h46l9 8-9 8H34Z" />
      <path className="fill-second/60" d="M86 44H42l-9 7 9 7h44Z" />
      <path d="M42 30h24M52 51h24" />
      <path className="stroke-second" d="M40 80c0-6-4-6-4-10M80 80c0-5 4-6 4-9" />
    </>
  ),
  letter: (
    <>
      <path className="fill-card" d="M28 24h50l12 12v44H28Z" />
      <path d="M78 24v12h12M38 40h26M38 50h40M38 60h30" />
      <path className="fill-primary/55" d="M96 12c-14 4-24 16-28 34l4 2c10-8 20-20 24-36Z" />
      <path d="M66 52c4-10 12-20 20-28" />
      <path className="fill-second/60" d="M36 68h10v7H36Z" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type DrawingName = keyof typeof DRAWINGS;

/** A small picture for a page with nothing on it yet, a first start or a wait. */
export function Drawing({
  name,
  isSmall = false,
  className,
}: {
  name: DrawingName;
  isSmall?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 120 88"
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("w-auto stroke-muted", isSmall ? "h-10" : "h-20", className)}
      aria-hidden
    >
      {DRAWINGS[name]}
    </svg>
  );
}
