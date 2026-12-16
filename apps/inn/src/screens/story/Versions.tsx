import { ChevronLeft, ChevronRight, Play, RefreshCw } from "lucide-react";
import { IconButton } from "../../ui/controls";
import { SlidingNumber } from "../../ui/motion";

/** ‹ 1 / 3 ›, for choosing among versions. On the newest reply, › past the last writes a new one. */
export function Versions({
  index,
  count,
  canWriteNew,
  isDisabled,
  onPick,
  onContinue,
}: {
  onContinue?: () => void;
  index: number;
  count: number;
  canWriteNew: boolean;
  isDisabled: boolean;
  onPick: (index: number) => void;
}) {
  const isLast = index >= count - 1;
  const more = onContinue && (
    <IconButton label="Continue this reply" size="xs" disabled={isDisabled} onClick={onContinue}>
      <Play />
    </IconButton>
  );
  if (count <= 1) {
    if (!canWriteNew) return <span />;
    return (
      <span className="inline-flex items-center gap-0.5 text-muted">
        <IconButton
          label="Write another version"
          size="xs"
          disabled={isDisabled}
          onClick={() => onPick(index + 1)}
        >
          <RefreshCw />
        </IconButton>
        {more}
      </span>
    );
  }
  return (
    <fieldset className="inline-flex items-center gap-0.5 font-sans text-xs text-muted">
      <legend className="sr-only">Versions</legend>
      <IconButton
        label="Previous version"
        size="xs"
        disabled={isDisabled || index <= 0}
        onClick={() => onPick(index - 1)}
      >
        <ChevronLeft />
      </IconButton>
      <span className="min-w-9 text-center font-medium tabular-nums" aria-live="polite">
        <SlidingNumber value={index + 1} /> / {count}
      </span>
      <IconButton
        label={isLast && canWriteNew ? "Write another version" : "Next version"}
        size="xs"
        disabled={isDisabled || (isLast && !canWriteNew)}
        onClick={() => onPick(index + 1)}
      >
        {isLast && canWriteNew ? <RefreshCw /> : <ChevronRight />}
      </IconButton>
      {more}
    </fieldset>
  );
}
