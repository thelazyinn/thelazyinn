import type { EngineError } from "@thelazyinn/core";
import { cx } from "../../ui/controls";
import type { Memory } from "./useMemory";

const RADIUS = 9;
const ROUND = 2 * Math.PI * RADIUS;

export const fillOf = (memory: Memory): number =>
  Math.min(1, Math.max(0, memory.total / Math.max(1, memory.limit - memory.reserve)));

/** A small ring that shows how much of the AI's memory the story uses. Tap it for details. */
export function MemoryGauge({
  memory,
  error,
  onOpen,
}: {
  memory?: Memory;
  error?: EngineError;
  onOpen: () => void;
}) {
  const fill = memory ? fillOf(memory) : 0;
  const tone = !memory
    ? "text-muted"
    : memory.isOverLimit
      ? "text-danger"
      : memory.isNearLimit
        ? "text-primary"
        : "text-muted";
  const label = memory
    ? `The AI's memory is ${Math.round(fill * 100)}% full${memory.isNearLimit ? ". Nearly full" : ""}`
    : error
      ? "The AI's memory: no information yet"
      : "Measuring the AI's memory";
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      className="inline-flex size-11 items-center justify-center rounded-xl hover:bg-accent md:size-9"
    >
      <svg viewBox="0 0 24 24" className={cx("size-6", tone)} aria-hidden>
        <circle
          cx="12"
          cy="12"
          r={RADIUS}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="3"
        />
        {memory && (
          <circle
            cx="12"
            cy="12"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={`${ROUND * fill} ${ROUND}`}
            transform="rotate(-90 12 12)"
          />
        )}
      </svg>
    </button>
  );
}
