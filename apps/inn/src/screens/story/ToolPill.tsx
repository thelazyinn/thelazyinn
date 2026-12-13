import type { MessagePart } from "@thelazyinn/core";
import type { View } from "@thelazyinn/sdk";
import { Check, ChevronRight, LoaderCircle, TriangleAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { cx } from "../../ui/controls";
import { AddonView } from "../addons/AddonView";

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;
type Outcome = { text?: string; isError?: boolean; view?: View | null };

const outcomeOf = (part: ToolPart): Outcome =>
  typeof part.result === "object" && part.result !== null ? (part.result as Outcome) : {};

/** A tool the AI used, as a quiet line that opens to show what came back. */
export function ToolPill({ part }: { part: ToolPart }) {
  const [isOpen, setOpen] = useState(false);
  const { text, view } = outcomeOf(part);
  const name = part.tool.replace(/[_-]+/g, " ");
  const Icon =
    part.status === "pending" ? LoaderCircle : part.status === "failed" ? TriangleAlert : Check;
  return (
    <div className="my-1 font-sans text-sm">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className={cx(
          "inline-flex min-h-8 max-w-full items-center gap-2 rounded-full border border-line px-3 text-muted hover:text-text",
          part.status === "failed" && "border-danger/40",
        )}
      >
        <Wrench className="size-3.5 shrink-0" aria-hidden />
        <span className="shrink-0">{name}</span>
        <Icon
          className={cx("size-3.5 shrink-0", part.status === "pending" && "animate-spin")}
          aria-label={
            part.status === "pending" ? "Working" : part.status === "failed" ? "Failed" : "Done"
          }
        />
        {!isOpen && text && <span className="min-w-0 truncate text-text/80">{text}</span>}
        <ChevronRight
          className={cx("size-3.5 shrink-0 transition", isOpen && "rotate-90")}
          aria-hidden
        />
      </button>
      {view && part.addonId && (
        <div className="mt-1">
          <AddonView addonId={part.addonId} view={view} />
        </div>
      )}
      {isOpen && (
        <div className="mt-1 rounded-xl border border-line bg-card p-3">
          <p className="whitespace-pre-wrap break-words">{text || "No result yet."}</p>
        </div>
      )}
    </div>
  );
}
