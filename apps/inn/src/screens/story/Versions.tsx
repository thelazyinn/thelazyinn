import { ChevronLeft, ChevronRight, Play, RefreshCw } from "lucide-react";
import { IconButton } from "../../ui/controls";
import { SlidingNumber } from "../../ui/motion";

/** ‹ 1 / 3 ›, which only looks through the versions. Writing another has a button of its own. */
export function Versions({
  index,
  count,
  isDisabled,
  onPick,
  onWriteNew,
  onContinue,
}: {
  index: number;
  count: number;
  isDisabled: boolean;
  onPick: (index: number) => void;
  /** Left out where no other version can be written. */
  onWriteNew?: () => void;
  onContinue?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-0.5 font-sans text-xs text-muted">
      {count > 1 && (
        <fieldset className="inline-flex items-center gap-0.5">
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
            label="Next version"
            size="xs"
            disabled={isDisabled || index >= count - 1}
            onClick={() => onPick(index + 1)}
          >
            <ChevronRight />
          </IconButton>
        </fieldset>
      )}
      {onWriteNew && (
        <IconButton
          label="Write another version"
          size="xs"
          disabled={isDisabled}
          onClick={onWriteNew}
        >
          <RefreshCw />
        </IconButton>
      )}
      {onContinue && (
        <IconButton
          label="Continue this reply"
          size="xs"
          disabled={isDisabled}
          onClick={onContinue}
        >
          <Play />
        </IconButton>
      )}
    </span>
  );
}
