import type { EngineError } from "@thelazyinn/core";
import { cx } from "../../ui/controls";
import type { Memory } from "./useMemory";

const RADIUS = 8;
const ROUND = 2 * Math.PI * RADIUS;

export const fillOf = (memory: Memory): number =>
  Math.min(1, Math.max(0, memory.total / Math.max(1, memory.limit - memory.reserve)));

/** Quiet context-memory ring with subtle percentage readout on desktop. Tap for breakdown. */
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
  const pct = Math.round(fill * 100);
  const tone = !memory
    ? "text-muted"
    : memory.isOverLimit
      ? "text-danger"
      : memory.isNearLimit
        ? "text-primary"
        : "text-muted";
  const label = memory
    ? `The AI's memory is ${pct}% full${memory.isNearLimit ? ". Nearly full" : ""}`
    : error
      ? "The AI's memory: no information yet"
      : "Measuring the AI's memory";
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      className={cx(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors hover:bg-accent/80",
        tone,
      )}
    >
      <svg viewBox="0 0 22 22" className="size-4.5 shrink-0" aria-hidden>
        <circle
          cx="11"
          cy="11"
          r={RADIUS}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.24"
          strokeWidth="2.4"
        />
        {memory && (
          <circle
            cx="11"
            cy="11"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray={`${ROUND * fill} ${ROUND}`}
            transform="rotate(-90 11 11)"
          />
        )}
      </svg>
      {memory && <span className="hidden font-medium tabular-nums sm:inline">{pct}%</span>}
    </button>
  );
}
