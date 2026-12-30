import { ArrowLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { usePicture } from "../lib/engine";
import { describeError } from "../lib/errors";
import type { GuidePage } from "../lib/guidePages";
import { Button, cx, IconButton } from "./controls";
import { Drawing, type DrawingName } from "./drawings";
import { Guide } from "./Guide";
import { Island } from "./glass";

/** A full screen: header aligned to the exact same max-width column as its scrolling body. */
export function Page({
  title,
  onBack,
  actions,
  isWide = false,
  hideTitle = false,
  guide,
  children,
}: {
  title: string;
  onBack?: () => void;
  actions?: ReactNode;
  isWide?: boolean;
  hideTitle?: boolean;
  /** The page of the online guide about this screen. */
  guide?: GuidePage;
  children: ReactNode;
}) {
  const width = isWide ? "max-w-5xl" : "max-w-2xl";
  return (
    <div className="relative flex h-full min-h-0 flex-col bg-bg">
      <header className="inn-head inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)] pr-[var(--inn-win-controls-right)] max-md:pl-[var(--inn-mac-controls-left)]">
        <div
          className={cx(
            "mx-auto flex min-h-13 w-full items-center gap-2 px-4 touch:min-h-15 md:px-6",
            width,
          )}
        >
          {onBack && (
            <Island className="-ml-1.5">
              <IconButton
                label="Back"
                size="sm"
                className="not-in-[.inn-island]:-ml-1.5"
                onClick={onBack}
              >
                <ArrowLeft />
              </IconButton>
            </Island>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <h1
              className={cx(
                "min-w-0 truncate text-xl font-semibold tracking-tight text-balance",
                hideTitle && "sr-only",
              )}
            >
              {title}
            </h1>
            {guide && <Guide page={guide} about={title} />}
          </div>
          {actions && (
            <Island>
              <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
            </Island>
          )}
        </div>
      </header>
      <div className="inn-under-head relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={cx("mx-auto w-full inn-over-bar px-4 pt-6 md:px-6", width)}>{children}</div>
      </div>
    </div>
  );
}

/** A titled group of settings or fields. Use `variant="plain"` to avoid card-in-card nesting. */
export function Section({
  title,
  help,
  guide,
  variant = "card",
  children,
}: {
  title?: string;
  help?: ReactNode;
  /** The page of the online guide about this part. */
  guide?: GuidePage;
  variant?: "card" | "plain";
  children: ReactNode;
}) {
  return (
    <section className="mb-6 last:mb-0">
      {title && (
        <div className="mb-2 flex items-center gap-1 px-0.5">
          <h2 className="text-label font-semibold text-text">{title}</h2>
          {guide && <Guide page={guide} about={title} className="-my-1.5" />}
        </div>
      )}
      {help && <p className="mb-3 px-0.5 text-label leading-normal text-muted">{help}</p>}
      <div
        className={cx(
          "flex flex-col gap-4",
          variant === "card" &&
            "inn-card rounded-panel border border-hairline bg-card p-3.5 touch:py-4 shadow-[var(--shadow-card)] touch:border-transparent",
        )}
      >
        {children}
      </div>
    </section>
  );
}

export function EmptyState({
  drawing,
  title,
  text,
  action,
}: {
  /** For a page that has nothing yet, or a problem. Not for a search that finds nothing. */
  drawing?: DrawingName;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      {drawing && <Drawing name={drawing} className="mb-1" />}
      <h2 className="text-base font-semibold tracking-tight text-text">{title}</h2>
      {text && <p className="max-w-sm text-sm text-muted text-pretty">{text}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

const SHAPES = {
  rows: { list: "flex flex-col gap-2", item: "h-16 rounded-card" },
  cards: {
    list: "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5",
    item: "aspect-2/3 rounded-card",
  },
} as const;

/** Shows only when something takes a moment. `shape` holds the place of the list that comes. */
export function Loading({
  label = "Just a moment",
  shape,
}: {
  label?: string;
  shape?: keyof typeof SHAPES;
}) {
  if (shape) {
    const { list, item } = SHAPES[shape];
    return (
      <div role="status" aria-label={label} className={cx("inn-loading", list)}>
        {["a", "b", "c", "d"].map((key) => (
          <div key={key} className={cx("border border-hairline bg-card", item)} />
        ))}
      </div>
    );
  }
  return (
    <div role="status" className="inn-loading flex flex-col items-center gap-2 py-10">
      <Drawing name="lantern" className="h-14" />
      <span className="text-label text-muted">{label}…</span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, help } = describeError(error);
  return (
    <EmptyState
      title={title}
      text={help}
      action={
        onRetry && (
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    />
  );
}

/** Circular 1:1 avatar for user personas and compact fallback tokens. */
export function Avatar({
  name,
  hash,
  className = "size-9",
  isBlurred = false,
}: {
  name: string;
  hash?: string | null;
  className?: string;
  isBlurred?: boolean;
}) {
  const url = usePicture(hash);
  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-hairline bg-accent font-semibold text-primary uppercase select-none",
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          className={cx("size-full object-cover object-top", isBlurred && "scale-125 blur-xl")}
        />
      ) : (
        <span aria-hidden>{[...name.trim()][0] ?? "?"}</span>
      )}
    </span>
  );
}

/** 2:3 character portrait with warm atmospheric fallback monogram when no artwork is set. */
export function Portrait({
  name,
  hash,
  className = "w-9",
  letterClassName = "text-sm",
  isBlurred = false,
}: {
  name: string;
  hash?: string | null;
  className?: string;
  letterClassName?: string;
  isBlurred?: boolean;
}) {
  const url = usePicture(hash);
  return (
    <span
      className={cx(
        "relative flex aspect-2/3 shrink-0 items-center justify-center overflow-hidden border border-hairline bg-gradient-to-b from-accent to-surface font-reading font-semibold text-primary uppercase shadow-[var(--shadow-card)] select-none",
        !className?.includes("rounded-") && "rounded-part",
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          className={cx("size-full object-cover object-top", isBlurred && "scale-125 blur-xl")}
        />
      ) : (
        <span aria-hidden className={cx("opacity-90", letterClassName)}>
          {[...name.trim()][0] ?? "?"}
        </span>
      )}
    </span>
  );
}

/** A line that opens to show what few people need. */
export function More({
  label,
  isOpen,
  children,
}: {
  label: string;
  /** Open from the start. */
  isOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={isOpen} className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-label font-medium pointer-fine:min-h-9 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 shrink-0 text-muted transition-transform duration-(--inn-time-pop) ease-spring group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden
        />
        {label}
      </summary>
      {children}
    </details>
  );
}
