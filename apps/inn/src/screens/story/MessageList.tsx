import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowDown, Flag } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, cx } from "../../ui/controls";
import type { Other } from "./MessageActions";
import { MessageItem } from "./MessageItem";

const NEAR = 80;
const NO_OTHERS: Other[] = [];

/** The messages in a reading column. It follows new text only while the reader is at the bottom. */
export function MessageList({
  messages,
  cast,
  hasOlder,
  contextStartId,
  isBusy,
  scrollToEnd,
  onLoadOlder,
  children,
}: {
  messages: StoredMessage[];
  cast: CastMember[];
  hasOlder: boolean;
  contextStartId: string | null;
  isBusy: boolean;
  /** Changes when the reader sent something and wants to see the end. */
  scrollToEnd: number;
  onLoadOlder: () => Promise<void>;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const [isAway, setAway] = useState(false);
  const [isLoading, setLoading] = useState(false);

  const members = useMemo(() => new Map(cast.map((member) => [member.id, member])), [cast]);
  const others = useMemo<Other[]>(
    () =>
      cast
        .filter((member) => member.kind === "ai" && !member.hasLeft && !member.isMuted)
        .map((member) => ({ id: member.id, name: member.name })),
    [cast],
  );
  const writers = others.length > 1 ? others : NO_OTHERS;

  const toEnd = useCallback(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    isAtEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
    setAway(!isAtEnd.current);
  };

  useEffect(() => {
    const content = inner.current;
    if (!content) return;
    const watch = new ResizeObserver(() => {
      if (isAtEnd.current) toEnd();
    });
    watch.observe(content);
    return () => watch.disconnect();
  }, [toEnd]);
  useEffect(() => {
    void scrollToEnd;
    isAtEnd.current = true;
    toEnd();
  }, [scrollToEnd, toEnd]);
  const first = messages[0]?.id;
  useLayoutEffect(() => {
    const el = box.current;
    const kept = anchor.current;
    if (!el || !kept || !first) return;
    anchor.current = null;
    el.scrollTop = kept.top + (el.scrollHeight - kept.height);
  }, [first]);

  const loadOlder = async () => {
    const el = box.current;
    if (!el) return;
    setLoading(true);
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    isAtEnd.current = false;
    try {
      await onLoadOlder();
    } finally {
      setLoading(false);
    }
  };

  const lastId = messages.at(-1)?.id;
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onScroll={onScroll}
        className="h-full overflow-y-auto overscroll-contain px-2 md:px-4"
      >
        <div
          ref={inner}
          role="log"
          aria-label="The story"
          className="font-reading mx-auto flex w-full max-w-[calc(70ch+4rem)] flex-col py-4"
          style={{ fontSize: "var(--inn-text-size)" }}
        >
          {hasOlder && (
            <div className="flex justify-center pb-3 font-sans">
              <Button look="quiet" isBusy={isLoading} onClick={() => void loadOlder()}>
                Load earlier messages
              </Button>
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id}>
              {message.id === contextStartId && (
                <p className="my-3 flex items-center gap-3 font-sans text-xs text-muted">
                  <span className="h-px flex-1 bg-line" />
                  <Flag className="size-3.5" aria-hidden />
                  The AI starts reading here
                  <span className="h-px flex-1 bg-line" />
                </p>
              )}
              <MessageItem
                message={message}
                member={message.participantId ? members.get(message.participantId) : undefined}
                isLast={message.id === lastId}
                isBusy={isBusy}
                isStart={message.id === contextStartId}
                others={writers}
              />
            </div>
          ))}
          {children}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          isAtEnd.current = true;
          toEnd();
          setAway(false);
        }}
        aria-hidden={!isAway}
        tabIndex={isAway ? 0 : -1}
        className={cx(
          "absolute bottom-3 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-card px-4 text-sm shadow-lg transition md:min-h-9",
          isAway ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <ArrowDown className="size-4" aria-hidden /> Jump to latest
      </button>
    </div>
  );
}
