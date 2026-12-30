import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../ui/controls";

/** One of a few looks to choose from, with a small example of it. */
export function LookCard({
  name,
  hint,
  isChosen,
  onChoose,
  children,
}: {
  name: string;
  hint: string;
  isChosen: boolean;
  onChoose: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      onClick={onChoose}
      className={cx(
        "flex min-w-0 flex-col rounded-card border p-2.5 text-left transition-[border-color,background-color]",
        children === undefined ? "touch:px-4.5 touch:py-4" : "touch:p-3.5 touch:pb-4",
        isChosen
          ? "border-primary bg-primary/8 ring-1 ring-primary"
          : "border-hairline bg-surface/60 hover:border-line hover:bg-accent/40",
      )}
    >
      {children}
      <span
        className={cx("flex items-center gap-1.5", children !== undefined && "mt-1.5 touch:px-1.5")}
      >
        {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
        <span className="text-sm font-semibold text-text">{name}</span>
      </span>
      <span
        className={cx(
          "mt-0.5 text-xs leading-normal text-muted",
          children !== undefined && "touch:px-1.5",
        )}
      >
        {hint}
      </span>
    </button>
  );
}
