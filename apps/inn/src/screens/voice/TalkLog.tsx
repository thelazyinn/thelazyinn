import { type StoredMessage, withoutCues } from "@thelazyinn/core";
import { ScrollText } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { cx } from "../../ui/controls";
import { Avatar } from "../../ui/layout";
import type { StoryMeta } from "../story/useStory";

const ID = "talk-log";

export function LogButton({
  ref,
  isOpen,
  onToggle,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const label = isOpen ? "Close the conversation" : "Read the conversation";
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={isOpen}
      aria-controls={ID}
      onClick={onToggle}
      className="inn-talk relative col-start-3 row-start-1 inline-flex size-11 items-center justify-center justify-self-center rounded-full"
    >
      <span
        aria-hidden
        className={cx(
          "inn-talk-glass inn-talk-glass-quiet absolute inset-0 rounded-full",
          isOpen && "is-open",
        )}
      />
      <ScrollText className="relative size-[1.15rem]" strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** The conversation so far, to read without leaving voice mode. */
export function TalkLog({
  isOpen,
  meta,
  messages,
}: {
  isOpen: boolean;
  meta: StoryMeta;
  messages: readonly StoredMessage[];
}) {
  return (
    <AnimatePresence>
      {isOpen && (
        <m.section
          key="log"
          id={ID}
          aria-label="The conversation"
          initial={{ opacity: 0, scale: 0.12, y: 24, filter: "blur(10px)" }}
          animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.12, y: 24, filter: "blur(10px)" }}
          transition={{ type: "spring", duration: 0.55, bounce: 0.18 }}
          // It grows out of its button, to the right of the microphone.
          style={{ transformOrigin: "calc(50% + 6.4rem) 100%" }}
          className="inn-log absolute bottom-full left-1/2 z-20 mb-4 short:mb-2 -ml-[min(14rem,50vw-1.25rem)] w-[min(28rem,100vw-2.5rem)] overflow-hidden rounded-panel"
        >
          <Lines meta={meta} messages={messages} />
        </m.section>
      )}
    </AnimatePresence>
  );
}

const textOf = ({ parts }: StoredMessage) =>
  parts
    .flatMap((part) => (part.type === "text" ? [withoutCues(part.text, true)] : []))
    .join("\n\n")
    .trim();

function Lines({ meta, messages }: { meta: StoryMeta; messages: readonly StoredMessage[] }) {
  const people = useMemo(() => new Map(meta.cast.map((one) => [one.id, one])), [meta.cast]);
  const list = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const said = messages.flatMap((message) => {
    const text = textOf(message);
    return text ? [{ id: message.id, text, isMe: message.role === "user", message }] : [];
  });
  const newest = said.at(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows new words, unless the person scrolled up to read
  useLayoutEffect(() => {
    const element = list.current;
    if (element && isAtEnd.current) element.scrollTop = element.scrollHeight;
  }, [newest?.id, newest?.text]);
  return (
    <div
      ref={list}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: so the arrow keys can scroll it
      tabIndex={0}
      onScroll={({ currentTarget: { scrollTop, clientHeight, scrollHeight } }) => {
        isAtEnd.current = scrollHeight - scrollTop - clientHeight < 40;
      }}
      className="inn-log-lines flex max-h-[min(58dvh,32rem)] flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-6 outline-none select-text"
    >
      {said.length === 0 && (
        <p className="py-6 text-center text-sm text-muted">Nothing has been said yet.</p>
      )}
      {said.map(({ id, text, isMe, message }) => {
        const who = people.get(message.participantId ?? "");
        return isMe ? (
          <p
            key={id}
            className="ml-10 self-end rounded-card rounded-br-tail bg-white/12 px-3.5 py-2 text-lead leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] touch:px-4 touch:py-3"
          >
            <span className="sr-only">You: </span>
            {text}
          </p>
        ) : (
          <div key={id} className="mr-6 flex gap-2.5">
            {who && (
              <Avatar
                name={who.name}
                hash={who.avatarHash}
                className="mt-0.5 size-7 shrink-0 border-0! text-xs"
              />
            )}
            <div className="min-w-0">
              {who && <p className="text-label font-medium text-muted">{who.name}</p>}
              <p className="font-reading text-lead leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                {text}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
