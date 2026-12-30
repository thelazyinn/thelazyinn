import { type MessagePart, toSdkToolCall } from "@thelazyinn/core";
import type { Action, View } from "@thelazyinn/sdk";
import { Check, ChevronRight, TriangleAlert, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ask } from "../../lib/engine";
import { cx } from "../../ui/controls";
import { RichMarkdown } from "../../ui/RichMarkdown";
import { PartSlot, useIsAddonOnHere } from "../addons/AddonDraw";
import { AddonView } from "../addons/AddonView";
import { useAddonList } from "../addons/addonStore";

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;
type Outcome = { text?: string; isError?: boolean; view?: View | null };

export const outcomeOf = (part: ToolPart): Outcome =>
  typeof part.result === "object" && part.result !== null ? (part.result as Outcome) : {};

/** A tool the AI used: hidden if requested, custom display if provided, else quiet tonal pill. */
export function ToolPill({
  part,
  chatId,
  messageId,
  frame,
}: {
  part: ToolPart;
  chatId: string;
  messageId: string;
  /** Classes for the pill around what an addon drew. */
  frame?: string;
}) {
  const [isOpen, setOpen] = useState(false);
  const { list } = useAddonList();
  const [customView, setCustomView] = useState<View | null | undefined>(undefined);
  const addon = part.addonId ? list?.find((a) => a.id === part.addonId) : undefined;
  const isOnHere = useIsAddonOnHere();
  const isRunningAddon = addon?.status === "running" && isOnHere(addon.id);
  const hasOwnDisplay = isRunningAddon && addon.ownToolDisplays.includes(part.tool);
  const call = useMemo(() => toSdkToolCall(part), [part]);
  const callKey = JSON.stringify(call);

  useEffect(() => {
    if (part.isHidden || !part.addonId || !hasOwnDisplay) {
      setCustomView(undefined);
      return;
    }
    let active = true;
    const parsedCall = JSON.parse(callKey) as ReturnType<typeof toSdkToolCall>;
    void ask("addons.toolDisplay", {
      addonId: part.addonId,
      toolName: part.tool,
      call: parsedCall,
    }).then(
      (view) => {
        if (active) setCustomView(view);
      },
      () => {
        if (active) setCustomView(null);
      },
    );
    return () => {
      active = false;
    };
  }, [part.isHidden, part.addonId, part.tool, hasOwnDisplay, callKey]);

  if (part.isHidden) return null;

  const when = {
    tool: part.tool,
    ...(part.addonId && { addonId: part.addonId }),
  };

  const { text, view: savedView } = outcomeOf(part);
  const onAction =
    part.addonId && isRunningAddon
      ? async (action: Action) => {
          await ask("addons.toolAction", {
            addonId: part.addonId as string,
            toolName: part.tool,
            chatId,
            messageId,
            call,
            action,
          });
        }
      : undefined;

  // Until the addon has drawn it, show what it drew last time, or leave room for it.
  const isWaiting = customView === undefined && (hasOwnDisplay || (part.addonId && !list));
  const shownView = customView ?? (isWaiting || !hasOwnDisplay ? savedView : undefined);
  if (isWaiting && !shownView) return <div className="my-1.5 min-h-7.5" />;

  if (shownView && part.addonId) {
    return (
      <PartSlot
        part="reply.tool"
        when={when}
        messageId={messageId}
        callId={part.id}
        className={frame ? "font-sans" : "my-1.5 font-sans"}
      >
        {frame ? (
          <div data-hold className={frame}>
            <AddonView
              addonId={part.addonId}
              messageId={messageId}
              view={shownView}
              onAction={onAction}
            />
          </div>
        ) : (
          <AddonView
            addonId={part.addonId}
            messageId={messageId}
            view={shownView}
            onAction={onAction}
          />
        )}
      </PartSlot>
    );
  }

  const name = part.tool.replace(/[_-]+/g, " ");
  const isBusy =
    part.status === "pending" || part.status === "starting" || part.status === "running";
  const isFailed = part.status === "failed";
  const progress = part.progress;
  return (
    <PartSlot
      part="reply.tool"
      when={when}
      messageId={messageId}
      callId={part.id}
      className="my-1.5 font-sans text-xs"
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className={cx(
          "inline-flex min-h-7.5 max-w-full items-center gap-1.5 rounded-button border border-hairline bg-surface/80 px-2.5 py-1 text-muted transition-colors hover:bg-accent/70 hover:text-text",
          isFailed && "border-danger/40 text-danger",
        )}
      >
        <Wrench className="size-3.5 shrink-0" aria-hidden />
        <span className={cx("shrink-0 font-medium capitalize", isBusy && "inn-shimmer")}>
          {name}
        </span>
        {!isBusy &&
          (isFailed ? (
            <TriangleAlert className="size-3.5 shrink-0 text-danger" aria-label="Failed" />
          ) : (
            <Check className="size-3.5 shrink-0 text-primary" aria-label="Done" />
          ))}
        {isBusy && progress?.text && (
          <span className="min-w-0 truncate text-text/75">{progress.text}</span>
        )}
        {!isBusy && !isOpen && text && (
          <span className="min-w-0 truncate text-text/75">{text}</span>
        )}
        <ChevronRight
          className={cx(
            "size-3.5 shrink-0 transition-transform duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
      </button>
      {isBusy && progress?.fraction !== undefined && (
        <div className="mt-1 h-1.5 w-40 overflow-hidden rounded-full bg-line">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${Math.round(progress.fraction * 100)}%` }}
          />
        </div>
      )}
      {savedView && part.addonId && (
        <div className="mt-1.5">
          <AddonView addonId={part.addonId} view={savedView} onAction={onAction} />
        </div>
      )}
      {isOpen && (
        <div className="mt-1.5 rounded-control border border-hairline bg-surface/70 p-3 text-label text-text/90 touch:p-4">
          <RichMarkdown text={text || "No result yet."} mode="notes" />
        </div>
      )}
    </PartSlot>
  );
}
