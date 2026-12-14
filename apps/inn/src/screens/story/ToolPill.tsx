import type { MessagePart } from "@thelazyinn/core";
import type { View } from "@thelazyinn/sdk";
import { Check, ChevronRight, TriangleAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { cx } from "../../ui/controls";
import { RichMarkdown } from "../../ui/RichMarkdown";
import { AddonView } from "../addons/AddonView";

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;
type Outcome = { text?: string; isError?: boolean; view?: View | null };

const outcomeOf = (part: ToolPart): Outcome =>
  typeof part.result === "object" && part.result !== null ? (part.result as Outcome) : {};

/** A tool the AI used, rendered as a quiet tonal pill with shimmer while pending. */
export function ToolPill({ part }: { part: ToolPart }) {
  const [isOpen, setOpen] = useState(false);
  const { text, view } = outcomeOf(part);
  const name = part.tool.replace(/[_-]+/g, " ");
  const isPending = part.status === "pending";
  const isFailed = part.status === "failed";
  return (
    <div className="my-1.5 font-sans text-xs">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className={cx(
          "inline-flex min-h-7.5 max-w-full items-center gap-1.5 rounded-lg border border-hairline bg-surface/80 px-2.5 py-1 text-muted transition-colors hover:bg-accent/70 hover:text-text",
          isFailed && "border-danger/40 text-danger",
        )}
      >
        <Wrench className="size-3.5 shrink-0" aria-hidden />
        <span className={cx("shrink-0 font-medium capitalize", isPending && "inn-shimmer")}>
          {name}
        </span>
        {!isPending &&
          (isFailed ? (
            <TriangleAlert className="size-3.5 shrink-0 text-danger" aria-label="Failed" />
          ) : (
            <Check className="size-3.5 shrink-0 text-primary" aria-label="Done" />
          ))}
        {!isOpen && text && <span className="min-w-0 truncate text-text/75">{text}</span>}
        <ChevronRight
          className={cx(
            "size-3.5 shrink-0 transition-transform duration-150",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
      </button>
      {view && part.addonId && (
        <div className="mt-1.5">
          <AddonView addonId={part.addonId} view={view} />
        </div>
      )}
      {isOpen && (
        <div className="mt-1.5 rounded-xl border border-hairline bg-surface/70 p-3 text-[13px] text-text/90">
          <RichMarkdown text={text || "No result yet."} mode="notes" />
        </div>
      )}
    </div>
  );
}
