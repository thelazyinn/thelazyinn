import { ArrowLeft, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { usePicture } from "../lib/engine";
import { describeError } from "../lib/errors";
import { Button, cx, IconButton } from "./controls";

/** A whole screen: a fixed title row, then a scrolling, centred column. */
export function Page({
  title,
  onBack,
  actions,
  isWide = false,
  children,
}: {
  title: string;
  onBack?: () => void;
  actions?: ReactNode;
  isWide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] md:px-4">
        {onBack && (
          <IconButton label="Back" onClick={onBack}>
            <ArrowLeft />
          </IconButton>
        )}
        <h1 className="min-w-0 flex-1 truncate px-2 text-lg font-semibold">{title}</h1>
        {actions}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div
          className={cx(
            "mx-auto w-full px-4 pt-2 pb-10 md:px-6",
            isWide ? "max-w-5xl" : "max-w-2xl",
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** A titled group of settings or fields. */
export function Section({
  title,
  help,
  children,
}: {
  title?: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-6">
      {title && <h2 className="mb-1 px-1 text-sm font-semibold text-muted">{title}</h2>}
      {help && <p className="mb-2 px-1 text-sm text-muted">{help}</p>}
      <div className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-4">
        {children}
      </div>
    </section>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      {icon && <div className="text-muted [&_svg]:size-10">{icon}</div>}
      <h2 className="text-lg font-semibold">{title}</h2>
      {text && <p className="max-w-sm text-sm text-muted">{text}</p>}
      {action}
    </div>
  );
}

export const Loading = ({ label = "Loading" }: { label?: string }) => (
  <div role="status" aria-label={label} className="flex justify-center py-16 text-muted">
    <LoaderCircle className="size-6 animate-spin" aria-hidden />
  </div>
);

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, help } = describeError(error);
  return (
    <EmptyState
      title={title}
      text={help}
      action={onRetry && <Button onClick={onRetry}>Try again</Button>}
    />
  );
}

export function Avatar({
  name,
  hash,
  className = "size-10",
}: {
  name: string;
  hash?: string | null;
  className?: string;
}) {
  const url = usePicture(hash);
  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent font-semibold text-primary uppercase",
        className,
      )}
    >
      {url ? (
        <img src={url} alt="" className="size-full object-cover object-top" />
      ) : (
        <span aria-hidden>{[...name.trim()][0] ?? "?"}</span>
      )}
    </span>
  );
}
