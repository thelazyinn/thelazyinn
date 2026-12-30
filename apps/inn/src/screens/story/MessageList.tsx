import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowDown, Flag } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import { useSettings } from "../../lib/settings";
import { Button, cx } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { glide } from "../../ui/timing";
import { MessagePicturesProvider } from "../pictures/MessagePictures";
import { castColors, isGroup } from "./castColors";
import type { Other } from "./MessageActions";
import { MessageItem } from "./MessageItem";
import { scriptColumn } from "./scriptColumn";
import { useSendFlight } from "./sendFlight";
import type { SendingMessage } from "./useStory";

const NO_OTHERS: Other[] = [];

/** Smooth streaming reading column backed by `use-stick-to-bottom`. */
export function MessageList({
  messages,
  cast,
  hasOlder,
  contextStartId,
  isBusy,
  sending,
  scrollToEnd,
  scrollTarget,
  note,
  onLoadOlder,
  children,
}: {
  messages: StoredMessage[];
  cast: CastMember[];
  hasOlder: boolean;
  contextStartId: string | null;
  isBusy: boolean;
  sending?: SendingMessage | null;
  /** Changes when the reader sent something and wants to see the end. */
  scrollToEnd: number;
  scrollTarget?: { messageId: string; seq: number } | null;
  /** Something to say right under one of the messages. */
  note?: { messageId: string; content: ReactNode } | null;
  onLoadOlder: () => Promise<void>;
  children?: ReactNode;
}) {
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } = useStickToBottom({
    resize: "smooth",
    initial: "instant",
  });
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const [isLoading, setLoading] = useState(false);

  const members = useMemo(() => new Map(cast.map((member) => [member.id, member])), [cast]);
  const colors = useMemo(() => castColors(cast), [cast]);
  const isInGroup = useMemo(() => isGroup(cast), [cast]);
  const chatStyle = useSettings()?.chatStyle ?? "bubbles";
  const names = useMemo(() => scriptColumn(cast.map((member) => member.name)), [cast]);
  const others = useMemo<Other[]>(
    () =>
      cast
        .filter((member) => member.kind === "ai" && !member.hasLeft && !member.isMuted)
        .map((member) => ({ id: member.id, name: member.name })),
    [cast],
  );
  const writers = others.length > 1 ? others : NO_OTHERS;
  const faces = useMemo(
    () =>
      cast.flatMap((member) => (!member.hasLeft && member.avatarHash ? [member.avatarHash] : [])),
    [cast],
  );

  useEffect(() => {
    if (scrollToEnd > 0) void scrollToBottom(glide() === "smooth" ? "smooth" : "instant");
  }, [scrollToEnd, scrollToBottom]);

  useEffect(() => {
    if (!scrollTarget) return;
    const target = contentRef.current?.querySelector(
      `[data-message-id="${CSS.escape(scrollTarget.messageId)}"]`,
    );
    target?.scrollIntoView({ behavior: glide(), block: "center" });
  }, [scrollTarget, contentRef]);

  const first = messages[0]?.id;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const kept = anchor.current;
    if (!el || !kept || !first) return;
    anchor.current = null;
    el.scrollTop = kept.top + (el.scrollHeight - kept.height);
  }, [first, scrollRef]);

  const loadOlder = async () => {
    const el = scrollRef.current;
    if (!el) return;
    setLoading(true);
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    try {
      await onLoadOlder();
    } finally {
      setLoading(false);
    }
  };

  const messageIds = useMemo(() => messages.map((message) => message.id), [messages]);
  const lastId = messages.at(-1)?.id;
  const lastUserId = messages.findLast((message) => message.role === "user")?.id;
  useSendFlight(contentRef, Boolean(sending), lastUserId);
  return (
    <div className="relative mt-[calc(var(--head-h,0px)*-1)] min-h-0 flex-1">
      <div
        ref={scrollRef}
        className="h-full overflow-y-auto overscroll-contain scroll-pt-[var(--head-h,0px)] scroll-pb-[var(--composer-h,0px)] px-3 md:pr-[calc(1.5rem+var(--room-right,0px))] md:pl-[calc(1.5rem+var(--room-left,0px))]"
      >
        <div
          ref={contentRef}
          role="log"
          aria-label="The story"
          className="mx-auto flex w-full max-w-[min(100%,var(--inn-chat-width))] flex-col gap-2.5 pt-[calc(1rem+var(--head-h,0px))]"
          style={{ "--script-names": names } as CSSProperties}
        >
          {hasOlder && (
            <div className="flex justify-center pb-3 font-sans">
              <Button look="quiet" size="sm" isBusy={isLoading} onClick={() => void loadOlder()}>
                Load earlier messages
              </Button>
            </div>
          )}
          <MessagePicturesProvider messageIds={messageIds} faces={faces}>
            {messages.map((message) => (
              <div
                key={message.id}
                data-message-id={message.id}
                data-tint={colors.get(message.participantId ?? "")}
              >
                {message.id === contextStartId && (
                  <p className="my-4 flex items-center gap-3 font-sans text-xs text-muted">
                    <span className="h-px flex-1 bg-hairline" />
                    <Flag className="size-3.5" aria-hidden />
                    The AI starts reading here
                    <span className="h-px flex-1 bg-hairline" />
                  </p>
                )}
                <MessageItem
                  message={message}
                  member={message.participantId ? members.get(message.participantId) : undefined}
                  isLast={message.id === lastId}
                  isLastUser={message.id === lastUserId}
                  isBusy={isBusy}
                  isStart={message.id === contextStartId}
                  others={writers}
                  isInGroup={isInGroup}
                />
                {note?.messageId === message.id && note.content}
              </div>
            ))}
          </MessagePicturesProvider>
          {sending && (
            <article
              className={cx(chatStyle === "bubbles" && "flex flex-col items-end")}
              aria-label="Sending message"
            >
              {/* As tall as the saved message, which takes its place. */}
              {chatStyle === "bubbles" && (
                <p className="mb-0.5 px-1 font-sans text-xs font-medium text-muted">
                  {members.get(sending.participantId ?? "")?.name ?? "\u00a0"}
                </p>
              )}
              <div
                data-sending
                className={cx(
                  chatStyle === "bubbles" &&
                    "max-w-[min(94%,54ch)] rounded-card md:max-w-[min(86%,54ch)] rounded-br-tail border border-bubble-user-line bg-bubble-user px-4 py-2.5 shadow-[var(--shadow-card)] touch:py-3",
                  chatStyle === "novel" && "mx-6 md:mx-12",
                  chatStyle === "script" && "pl-4 md:pl-[calc(var(--script-names)+1.25rem)]",
                )}
              >
                {sending.text && <p className="whitespace-pre-wrap break-words">{sending.text}</p>}
              </div>
              <p className="inn-late mt-0.5 flex min-h-7 items-center justify-end px-1 font-sans text-tiny text-muted">
                Sending…
              </p>
            </article>
          )}
          {children}
          {/* Not padding: the list only follows its end when what is inside it grows. */}
          <div
            aria-hidden
            className="shrink-0"
            style={{ height: "calc(var(--composer-h, 8.5rem) + 0.375rem)" }}
          />
        </div>
      </div>
      <div
        className="pointer-events-none absolute inset-x-0 z-20 px-3 md:pr-[calc(1.5rem+var(--room-right,0px))] md:pl-[calc(1.5rem+var(--room-left,0px))]"
        style={{
          bottom: "calc(var(--composer-h, 8.5rem) + var(--reading-bar-h, 0rem) + 0.25rem)",
        }}
      >
        <div className="mx-auto flex w-full max-w-[min(100%,var(--inn-chat-width))] justify-center">
          <Glass
            plain="border border-hairline bg-card/95 shadow-[var(--shadow-float)]"
            className={cx(
              "rounded-full transition-[opacity,transform] active:scale-95",
              !isAtBottom
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none translate-y-1 opacity-0",
            )}
          >
            <button
              type="button"
              aria-label="Latest"
              title="Latest"
              onClick={() => void scrollToBottom(glide() === "smooth" ? "smooth" : "instant")}
              aria-hidden={isAtBottom}
              tabIndex={isAtBottom ? -1 : 0}
              className="flex size-8 items-center justify-center rounded-full pointer-coarse:size-11"
            >
              <ArrowDown className="size-4 text-primary" aria-hidden />
            </button>
          </Glass>
        </div>
      </div>
    </div>
  );
}
