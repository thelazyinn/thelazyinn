import type { CastMember, ChatStyle, StoredMessage } from "@thelazyinn/core";
import type { View } from "@thelazyinn/sdk";
import { memo, useRef, useState } from "react";
import { useSettings } from "../../lib/settings";
import { Button, cx, TextArea } from "../../ui/controls";
import { Avatar, Portrait } from "../../ui/layout";
import { AddonPlace } from "../addons/AddonPlace";
import { AddonView } from "../addons/AddonView";
import { AddonButtons } from "./AddonBits";
import { textOf, useActions } from "./actions";
import { MessageActions, type Other } from "./MessageActions";
import { Picture, Thinking } from "./MessageParts";
import { Prose } from "./Prose";
import { ReplyProblem } from "./ReplyProblem";
import { ToolPill } from "./ToolPill";
import { Versions } from "./Versions";

export type MessageProps = {
  message: StoredMessage;
  member: CastMember | undefined;
  /** The last message of the story. */
  isLast: boolean;
  isBusy: boolean;
  isStart: boolean;
  others: Other[];
};

const SWIPE = 70;

export const MessageItem = memo(function MessageItem({
  message,
  member,
  isLast,
  isBusy,
  isStart,
  others,
}: MessageProps) {
  const actions = useActions();
  const chatStyle: ChatStyle = useSettings()?.chatStyle ?? "bubbles";
  const [isEditing, setEditing] = useState(false);
  const isUser = message.role === "user";
  const isLatestReply = isLast && message.role === "assistant" && message.parentMessageId !== null;
  const isStreaming = message.status === "streaming";
  const addon = message.parts.find((part) => part.type === "addon");
  const name = addon?.name ?? member?.name ?? (isUser ? "You" : "Narrator");
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const canSwipe = message.versionCount > 1 || isLatestReply;

  const pick = (index: number) => actions.pick(message, index);
  const onTouchEnd = (event: React.TouchEvent) => {
    const from = swipe.current;
    swipe.current = null;
    const touch = event.changedTouches[0];
    if (!from || !touch || isBusy || !canSwipe || window.getSelection()?.toString()) return;
    const dx = touch.clientX - from.x;
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(touch.clientY - from.y) * 2) return;
    const next = message.versionIndex + (dx < 0 ? 1 : -1);
    if (next < 0 || (next >= message.versionCount && !isLatestReply)) return;
    pick(next);
  };

  const body = isEditing ? (
    <Editor
      message={message}
      onClose={() => setEditing(false)}
      onSave={(text, resend) => actions.edit(message, text, resend)}
    />
  ) : (
    <Parts message={message} isStreaming={isStreaming} />
  );

  const footer = !isEditing && (
    <div
      className={cx(
        "mt-0.5 flex min-h-7 items-center gap-2 font-sans",
        chatStyle === "bubbles" && isUser ? "justify-end" : "justify-between",
      )}
    >
      {canSwipe && !isStreaming ? (
        <Versions
          index={message.versionIndex}
          count={message.versionCount}
          canWriteNew={isLatestReply}
          isDisabled={isBusy}
          onPick={pick}
        />
      ) : chatStyle !== "bubbles" || !isUser ? (
        <span />
      ) : null}
      <MessageActions
        message={message}
        actions={actions}
        isBusy={isBusy}
        isLatest={isLast}
        isStart={isStart}
        others={others}
        onEdit={() => setEditing(true)}
      />
    </div>
  );

  const extras = (
    <>
      {!isStreaming && (
        <div className="font-sans">
          <AddonPlace place="message.footer" chatId={actions.chatId} messageId={message.id} />
          <AddonButtons place="message.footer" chatId={actions.chatId} messageId={message.id} />
        </div>
      )}
      {message.status === "failed" && message.error !== null && (
        <ReplyProblem error={message.error} message={message} isLatest={isLast} />
      )}
      {message.status === "stopped" && isLast && !isBusy && (
        <div className="mt-2 flex gap-2 font-sans">
          <Button size="sm" onClick={() => actions.continueReply(message)}>
            Continue
          </Button>
        </div>
      )}
    </>
  );

  const touchHandlers = {
    style: canSwipe ? { touchAction: "pan-y" as const } : undefined,
    onTouchStart: (event: React.TouchEvent) => {
      const touch = event.touches[0];
      swipe.current =
        touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchEnd,
  };

  /* ── Style 1: Bubbles (Default Cozy Messenger Sanctuary) ── */
  if (chatStyle === "bubbles") {
    if (isUser) {
      return (
        <article
          aria-label={`${name}, message`}
          className="group flex flex-col items-end"
          {...touchHandlers}
        >
          <div className="flex max-w-[min(86%,54ch)] items-end gap-2">
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex items-center justify-end gap-1.5 px-1 font-sans">
                <span className="text-xs font-medium text-muted">{name}</span>
                {message.status === "stopped" && (
                  <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                    Stopped
                  </span>
                )}
              </div>
              <div
                className={cx(
                  "rounded-2xl rounded-br-sm border border-bubble-user-line bg-bubble-user px-4 py-2.5 shadow-[var(--shadow-card)]",
                  isEditing && "w-[min(86vw,54ch)]",
                )}
              >
                {body}
              </div>
              {footer}
              {extras}
            </div>
            <Avatar
              name={name}
              hash={member?.avatarHash}
              className="mb-7.5 hidden size-7 text-xs sm:flex"
            />
          </div>
        </article>
      );
    }

    return (
      <article
        aria-label={`${name}, message`}
        className="group flex items-start gap-2.5 md:gap-3"
        {...touchHandlers}
      >
        <Portrait
          name={name}
          hash={member?.avatarHash}
          className="mt-4.5 w-8 rounded-lg md:w-9"
          letterClassName="text-xs md:text-sm"
        />
        <div className="min-w-0 max-w-[min(90%,62ch)] flex-1">
          <div className="mb-0.5 flex items-center gap-2 px-0.5 font-sans">
            <span className="text-xs font-semibold text-muted">{name}</span>
            {message.status === "stopped" && (
              <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                Stopped
              </span>
            )}
          </div>
          <div className="rounded-2xl rounded-tl-sm border border-hairline bg-card px-4 py-3 shadow-[var(--shadow-card)]">
            {body}
          </div>
          {footer}
          {extras}
        </div>
      </article>
    );
  }

  /* ── Style 2: Novel (Editorial Book Flow) ── */
  if (chatStyle === "novel") {
    return (
      <article
        aria-label={`${name}, message`}
        className={cx(
          "group py-1.5",
          isUser && "my-0.5 rounded-r-xl border-l-2 border-primary/55 bg-surface/55 py-2 pr-3 pl-4",
        )}
        {...touchHandlers}
      >
        <div className="mb-1 flex items-center gap-2 font-sans">
          {isUser ? (
            <Avatar name={name} hash={member?.avatarHash} className="size-5.5 text-[11px]" />
          ) : (
            <Portrait
              name={name}
              hash={member?.avatarHash}
              className="w-5 rounded"
              letterClassName="text-[10px]"
            />
          )}
          <span className="text-xs font-semibold tracking-wide text-muted">{name}</span>
          {message.status === "stopped" && (
            <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">Stopped</span>
          )}
        </div>
        {body}
        {footer}
        {extras}
      </article>
    );
  }

  /* ── Style 3: Tavern Script (Compact Group RP) ── */
  return (
    <article
      aria-label={`${name}, message`}
      className={cx(
        "group flex items-start gap-2.5 rounded-xl px-2.5 py-1.5 md:px-3",
        isUser ? "bg-surface/65" : "border-b border-hairline/60 last:border-b-0",
      )}
      {...touchHandlers}
    >
      {isUser ? (
        <Avatar name={name} hash={member?.avatarHash} className="mt-0.5 size-7.5 text-xs" />
      ) : (
        <Portrait
          name={name}
          hash={member?.avatarHash}
          className="mt-0.5 w-7 rounded-md"
          letterClassName="text-xs"
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center gap-2 font-sans">
          <span
            className={cx("text-xs font-semibold", isUser ? "text-primary/90" : "text-text/85")}
          >
            {name}
          </span>
          {message.status === "stopped" && (
            <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">Stopped</span>
          )}
        </div>
        {body}
        {footer}
        {extras}
      </div>
    </article>
  );
});

function Parts({ message, isStreaming }: { message: StoredMessage; isStreaming: boolean }) {
  const pictures = message.parts.flatMap((part) => (part.type === "image" ? [part] : []));
  const isDrawn = message.parts.some((part) => part.type === "addon" && part.view);
  const hasWords = message.parts.some((part) => part.type === "text" && part.text.trim());
  return (
    <div className="min-w-0 break-words">
      {message.parts.map((part, index) => {
        const key = `${message.id}-${index}`;
        const isLastPart = index === message.parts.length - 1;
        if (part.type === "text" && isDrawn) return null;
        if (part.type === "text") {
          return part.text ? (
            <Prose key={key} text={part.text} isStreaming={isStreaming && isLastPart} />
          ) : null;
        }
        if (part.type === "thinking") {
          return <Thinking key={key} text={part.text} isLive={isStreaming && isLastPart} />;
        }
        if (part.type === "tool_call") return <ToolPill key={key} part={part} />;
        if (part.type === "addon" && part.view) {
          return <AddonView key={key} addonId={part.addonId} view={part.view as View} />;
        }
        return null;
      })}
      {pictures.length > 0 && (
        <div className="my-2 flex flex-wrap gap-2">
          {pictures.map((picture) => (
            <Picture key={picture.hash} hash={picture.hash} alt={picture.alt} />
          ))}
        </div>
      )}
      {isStreaming && !hasWords && (
        <span
          className="inline-block size-2 animate-pulse rounded-full bg-primary"
          role="status"
          aria-label="Writing"
        />
      )}
    </div>
  );
}

function Editor({
  message,
  onClose,
  onSave,
}: {
  message: StoredMessage;
  onClose: () => void;
  onSave: (text: string, resend: boolean) => Promise<boolean>;
}) {
  const [text, setText] = useState(textOf(message));
  const [isBusy, setBusy] = useState(false);
  const save = async (resend: boolean) => {
    setBusy(true);
    const done = await onSave(text, resend);
    setBusy(false);
    if (done) onClose();
  };
  return (
    <div className="flex flex-col gap-2 font-sans">
      <TextArea
        aria-label="Edit message"
        value={text}
        rows={5}
        autoFocus
        className="font-reading text-base leading-[var(--inn-line-height)] md:text-[length:var(--inn-text-size)]"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && onClose()}
      />
      <div className="flex flex-wrap justify-end gap-1.5">
        <Button look="quiet" size="sm" onClick={onClose}>
          Cancel
        </Button>
        {message.role === "user" && (
          <Button size="sm" isBusy={isBusy} disabled={!text.trim()} onClick={() => void save(true)}>
            Save & send again
          </Button>
        )}
        <Button
          look="primary"
          size="sm"
          isBusy={isBusy}
          disabled={!text.trim()}
          onClick={() => void save(false)}
        >
          Save
        </Button>
      </div>
    </div>
  );
}
