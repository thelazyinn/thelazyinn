import type { MessagePart, StoredMessage } from "@thelazyinn/core";
import { Brain, ChevronRight, Wrench } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cx } from "../../ui/controls";
import { Unfold } from "../../ui/motion";
import { RichMarkdown } from "../../ui/RichMarkdown";
import {
  PartSlot,
  useHasPartRules,
  useIsAddonOnHere,
  useIsPartHidden,
  usePartRuleMatcher,
  type WhenTarget,
} from "../addons/AddonDraw";
import { useAddonList } from "../addons/addonStore";
import { outcomeOf, ToolPill } from "./ToolPill";

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;

/** Whether an addon draws this call itself. Those belong under the reply, not in the activity line. */
export function useIsDrawnTool(): (part: ToolPart) => boolean {
  const { list } = useAddonList();
  const isOnHere = useIsAddonOnHere();
  return (part) => {
    if (part.isHidden || !part.addonId) return false;
    if (outcomeOf(part).view) return true;
    if (part.status === "failed" || !list) return false;
    const addon = list.find((one) => one.id === part.addonId);
    return (
      addon?.status === "running" && isOnHere(addon.id) && addon.ownToolDisplays.includes(part.tool)
    );
  };
}

const isRunning = (part: ToolPart) =>
  part.status === "pending" || part.status === "starting" || part.status === "running";

const nameOf = (part: ToolPart) => {
  const words = part.tool.replace(/[_-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What the AI did besides writing at one point in the reply, folded into one quiet line. */
export function Activity({
  message,
  indexes,
  chatId,
  whenTarget,
}: {
  message: StoredMessage;
  /** The parts this line covers. All of them when left out. */
  indexes?: readonly number[];
  chatId: string;
  whenTarget: WhenTarget;
}) {
  const [isOpen, setOpen] = useState(false);
  const isDrawn = useIsDrawnTool();
  const isThinkingHidden = useIsPartHidden("reply.thinking", whenTarget);
  const isThinkingDrawn = useHasPartRules("reply.thinking", whenTarget);
  const isToolTargeted = usePartRuleMatcher("reply.tool");
  const isStreaming = message.status === "streaming";
  const isThinking =
    isStreaming &&
    message.parts.at(-1)?.type === "thinking" &&
    (!indexes || indexes.includes(message.parts.length - 1));

  const startedAt = useRef<number | null>(null);
  const [seconds, setSeconds] = useState<number>();
  useEffect(() => {
    if (isThinking) {
      startedAt.current ??= Date.now();
    } else if (startedAt.current !== null) {
      const took = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
      startedAt.current = null;
      setSeconds((before) => (before ?? 0) + took);
    }
  }, [isThinking]);

  const steps = message.parts.flatMap(
    (
      part,
      index,
    ): { key: string; part: Extract<MessagePart, { type: "thinking" }> | ToolPart }[] => {
      const key = `${message.id}-${index}`;
      if (indexes && !indexes.includes(index)) return [];
      if (part.type === "thinking") return isThinkingHidden ? [] : [{ key, part }];
      if (part.type === "tool_call" && !part.isHidden && !isDrawn(part)) return [{ key, part }];
      return [];
    },
  );
  if (steps.length === 0) return null;

  const tools = steps.flatMap(({ part }) => (part.type === "tool_call" ? [part] : []));
  const running = isStreaming ? tools.findLast(isRunning) : undefined;
  const failed = tools.filter((part) => part.status === "failed").length;
  const isLive = isThinking || running !== undefined;
  const Icon = running || tools.length === steps.length ? Wrench : Brain;
  const isShownOutside = (part: (typeof steps)[number]["part"]) =>
    part.type === "thinking"
      ? isThinkingDrawn
      : isToolTargeted({ tool: part.tool, addonId: part.addonId ?? null });
  const draw = ({ key, part }: (typeof steps)[number]) =>
    part.type === "thinking" ? (
      <PartSlot key={key} part="reply.thinking" when={whenTarget} messageId={message.id}>
        <div className="text-label text-muted">
          <RichMarkdown text={part.text} mode="notes" isStreaming={isThinking} />
        </div>
      </PartSlot>
    ) : (
      <ToolPill key={key} part={part} chatId={chatId} messageId={message.id} />
    );
  const folded = steps.filter(({ part }) => !isShownOutside(part));
  const outside = steps.filter(({ part }) => isShownOutside(part)).map(draw);
  if (folded.length === 0) return <div className="mb-1">{outside}</div>;

  let label: string;
  if (running) label = `${running.progress?.text || nameOf(running)}…`;
  else if (isThinking) label = "Thinking…";
  else {
    const said: string[] = [];
    if (tools.length < steps.length) said.push(seconds ? `Thought for ${seconds}s` : "Thought");
    const only = tools.length === 1 ? tools[0] : undefined;
    if (only) said.push(nameOf(only));
    else if (tools.length > 1) said.push(`${tools.length} steps`);
    label = said.join(" · ");
  }

  return (
    <div
      data-part={
        folded.every(({ part }) => part.type === "thinking")
          ? "reply.thinking"
          : folded.every(({ part }) => part.type === "tool_call")
            ? "reply.tool"
            : undefined
      }
      className="inn-activity mb-1 font-sans text-xs"
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-button px-2 text-muted transition-colors hover:bg-accent/55 hover:text-text"
      >
        <Icon
          className={cx("size-3.5 shrink-0", isLive && "inn-shimmer-icon text-primary")}
          aria-hidden
        />
        <span className={cx("min-w-0 truncate font-medium", isLive && "inn-shimmer")}>{label}</span>
        {failed > 0 && <span className="shrink-0 font-medium text-danger">· {failed} failed</span>}
        <ChevronRight
          className={cx(
            "size-3.5 shrink-0 transition-transform duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
      </button>
      <Unfold isOpen={isOpen}>
        <div className="mt-1 mb-1.5 ml-3 flex flex-col items-start gap-1 border-l-2 border-line-soft pl-3">
          {folded.map(draw)}
        </div>
      </Unfold>
      {outside}
    </div>
  );
}
