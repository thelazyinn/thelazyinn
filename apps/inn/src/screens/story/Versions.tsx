import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { cx, IconButton } from "../../ui/controls";

/** ‹ 1 / 3 ›, for choosing among versions. On the newest reply, › past the last writes a new one. */
export function Versions({
  index,
  count,
  canWriteNew,
  isDisabled,
  onPick,
}: {
  index: number;
  count: number;
  canWriteNew: boolean;
  isDisabled: boolean;
  onPick: (index: number) => void;
}) {
  const isLast = index >= count - 1;
  return (
    <fieldset className="mt-1 inline-flex items-center font-sans text-sm text-muted">
      <legend className="sr-only">Versions</legend>
      <IconButton
        label="Previous version"
        className="size-9 md:size-8"
        disabled={isDisabled || index <= 0}
        onClick={() => onPick(index - 1)}
      >
        <ChevronLeft />
      </IconButton>
      <span className="min-w-10 text-center tabular-nums" aria-live="polite">
        {index + 1} / {count}
      </span>
      <IconButton
        label={isLast && canWriteNew ? "Write another version" : "Next version"}
        className={cx("size-9 md:size-8")}
        disabled={isDisabled || (isLast && !canWriteNew)}
        onClick={() => onPick(index + 1)}
      >
        {isLast && canWriteNew ? <RefreshCw /> : <ChevronRight />}
      </IconButton>
    </fieldset>
  );
}
