import type { SyncState } from "@thelazyinn/core";
import { Check, LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "../../ui/controls";

type Activity = NonNullable<SyncState["activity"]>;

/** A small spinner that sits in a line of text. `Loading` is for a whole empty screen. */
export function Spinner({ label = "Working", className }: { label?: string; className?: string }) {
  return (
    <LoaderCircle
      role="status"
      aria-label={label}
      className={cx(
        "size-4 shrink-0 animate-spin motion-reduce:animate-none text-muted",
        className,
      )}
    />
  );
}

/** A bar that fills as far as `value` (0 to 1), or moves back and forth when it isn't known. */
export function ProgressBar({ value, label }: { value?: number; label: string }) {
  const isKnown = value !== undefined;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={isKnown ? Math.round(value * 100) : undefined}
      className="h-1.5 w-full overflow-hidden rounded-full bg-line"
    >
      <div
        className={cx(
          "h-full rounded-full bg-primary transition-[width] duration-300",
          !isKnown && "w-1/3 motion-safe:animate-pulse",
        )}
        style={isKnown ? { width: `${Math.max(3, Math.round(value * 100))}%` } : undefined}
      />
    </div>
  );
}

type StepState = "done" | "active" | "waiting";

/** A short list of what has happened, what is happening and what comes next. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col gap-4">{children}</ol>;
}

export function Step({
  state,
  title,
  children,
}: {
  state: StepState;
  title: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3" aria-current={state === "active" ? "step" : undefined}>
      <span
        aria-hidden
        className={cx(
          "mt-px flex size-5 shrink-0 items-center justify-center rounded-full",
          state === "done" && "bg-primary text-on-primary",
          state === "waiting" && "border border-line",
        )}
      >
        {state === "done" && <Check className="size-3" strokeWidth={3} />}
        {state === "active" && (
          <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none text-primary" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className={cx("text-sm leading-5 font-medium", state === "waiting" && "text-muted")}>
          {title}
        </p>
        {children}
      </div>
    </li>
  );
}

const two = (n: number) => String(n).padStart(2, "0");

function timeLeft(ms: number): string {
  const seconds = Math.max(5, Math.round(ms / 5000) * 5);
  if (seconds < 60) return `about ${seconds} seconds left`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90
    ? `about ${minutes} ${minutes === 1 ? "minute" : "minutes"} left`
    : "a long while left";
}

/**
 * How long a step has taken, and when it is counted how long it has left. Says nothing at first,
 * because a guess made in the first seconds is wrong more often than it helps.
 */
export function timeNote(elapsed: number, done?: number, total?: number): string {
  if (done !== undefined && total !== undefined && done >= 2 && done < total && elapsed >= 3000) {
    return timeLeft((elapsed / done) * (total - done));
  }
  if (elapsed >= 10_000) {
    const seconds = Math.floor(elapsed / 1000);
    return `Still working, ${Math.floor(seconds / 60)}:${two(seconds % 60)} so far`;
  }
  return "";
}

/** `timeNote` for a step that started when `key` last changed, kept fresh every second. */
export function useTimeNote(key: string, done?: number, total?: number): string {
  const started = useRef({ key, at: Date.now() });
  if (started.current.key !== key) started.current = { key, at: Date.now() };
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return timeNote(Date.now() - started.current.at, done, total);
}

/** What a round is doing, in words. Counts show as a fraction of a bar. */
export function activityWords(activity: Activity): { text: string; value?: number } {
  const { step, done, total } = activity;
  const counted = total !== undefined && total > 0 && done !== undefined;
  const value = counted ? Math.min(1, done / total) : undefined;
  const of = counted ? ` ${Math.min(done + (step === "removing" ? 0 : 1), total)} of ${total}` : "";
  switch (step) {
    case "storage":
      return { text: "Checking your storage…" };
    case "uploading":
      return { text: `Uploading pictures${of}…`, value };
    case "saving":
      return { text: "Saving your stories…" };
    case "downloading":
      return { text: `Downloading pictures${of}…`, value };
    case "applying":
      return { text: `Adding what arrived${of}…`, value };
    case "removing":
      return {
        text: `Clearing what the old password opened${counted ? `, ${done} of ${total}` : ""}…`,
        value,
      };
  }
}

/** The line and bar for whatever sync is doing now. Nothing when it is idle. */
export function ActivityLine({ activity }: { activity?: Activity }) {
  const note = useTimeNote(activity?.step ?? "", activity?.done, activity?.total);
  if (!activity) return null;
  const { text, value } = activityWords(activity);
  return (
    <div className="flex flex-col gap-1.5">
      <p role="status" className="text-label leading-normal text-muted">
        {text}
        {note && <span className="block">{note}</span>}
      </p>
      <ProgressBar value={value} label={text} />
    </div>
  );
}

/** A step's heading and the sentence under it. */
export function StepHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      {children && <p className="text-sm leading-normal text-muted text-pretty">{children}</p>}
    </div>
  );
}

/** Where a step's buttons go: the main one first, full width on a phone. */
export function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&>button:first-child]:max-sm:w-full">
      {children}
    </div>
  );
}

export function Problem({ error }: { error?: string }) {
  return (
    error && (
      <p role="alert" className="text-label leading-normal text-danger">
        {error}
      </p>
    )
  );
}
