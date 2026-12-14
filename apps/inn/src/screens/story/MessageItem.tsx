import type { CastMember, ChatStyle, StoredMessage } from "@thelazyinn/core";
import type { Action, Look, View } from "@thelazyinn/sdk";
import { memo, useMemo, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button, cx, TextArea } from "../../ui/controls";
import { Avatar, Portrait } from "../../ui/layout";
import {
  PartSlot,
  type ResolvedMark,
  useIsNear,
  useIsPartHidden,
  useMessageMarks,
  useResolvedLook,
  type WhenTarget,
} from "../addons/AddonDraw";
import { AddonView } from "../addons/AddonView";
import { AddonButtons } from "./AddonBits";
import { textOf, useActions } from "./actions";
import {
  MessageActionSheet,
  MessageActions,
  type Other,
  useMessageMenuItems,
} from "./MessageActions";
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

const WIDTH_BUBBLE: Record<NonNullable<Look["width"]>, string> = {
  narrow: "max-w-[min(72%,40ch)]",
  normal: "",
  full: "w-full max-w-full",
};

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
  const [menuSheetOpen, setMenuSheetOpen] = useState(false);
  const [isNear, rootRef] = useIsNear();
  const isUser = message.role === "user";
  const isLatestReply = isLast && message.role === "assistant" && message.parentMessageId !== null;
  const isStreaming = message.status === "streaming";
  const addon = message.parts.find((part) => part.type === "addon");
  const name = addon?.name ?? member?.name ?? (isUser ? "You" : "Narrator");
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const canSwipe = message.versionCount > 1 || isLatestReply;

  const whenTarget = useMemo<WhenTarget>(
    () => ({
      role: message.role,
      participantId: message.participantId,
      characterId: member?.characterId ?? null,
      isLatest: isLast,
      addonId: addon?.addonId ?? null,
    }),
    [message.role, message.participantId, member?.characterId, isLast, addon?.addonId],
  );

  const look = useResolvedLook(whenTarget);
  const actionsHidden = useIsPartHidden("message.actions", whenTarget);
  const plainText = textOf(message);
  const marks = useMessageMarks({
    text: plainText,
    when: whenTarget,
    isStreaming,
    isVisible: isNear || isLast,
  });

  const fallbackMenuItems = useMessageMenuItems({
    message,
    actions,
    isBusy,
    isLatest: isLast,
    isStart,
    others,
    onEdit: () => setEditing(true),
  });

  const pick = (index: number) => actions.pick(message, index);
  const onTouchEnd = (event: React.TouchEvent) => {
    clearTimeout(longPressTimer.current);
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
    <PartSlot
      part="message.body"
      when={whenTarget}
      messageId={message.id}
      lazy
      isStreaming={isStreaming}
    >
      <div style={look.bodyStyle}>
        <Parts
          message={message}
          chatId={actions.chatId}
          isStreaming={isStreaming}
          whenTarget={whenTarget}
          marks={marks}
        />
      </div>
    </PartSlot>
  );

  const footer = !isEditing && (
    <div
      className={cx(
        "mt-0.5 flex min-h-7 items-center gap-2 font-sans",
        chatStyle === "bubbles" && isUser ? "justify-end" : "justify-between",
      )}
    >
      {canSwipe && !isStreaming ? (
        <PartSlot part="message.versions" when={whenTarget} messageId={message.id} lazy>
          <Versions
            index={message.versionIndex}
            count={message.versionCount}
            canWriteNew={isLatestReply}
            isDisabled={isBusy}
            onPick={pick}
          />
        </PartSlot>
      ) : chatStyle !== "bubbles" || !isUser ? (
        <span />
      ) : null}
      <PartSlot part="message.actions" when={whenTarget} messageId={message.id} lazy>
        <MessageActions
          message={message}
          actions={actions}
          isBusy={isBusy}
          isLatest={isLast}
          isStart={isStart}
          others={others}
          onEdit={() => setEditing(true)}
        />
      </PartSlot>
    </div>
  );

  const extras = (
    <>
      {!isStreaming && (
        <div className="font-sans">
          <PartSlot part="message.footer" when={whenTarget} messageId={message.id} lazy />
          <AddonButtons place="message.footer" chatId={actions.chatId} messageId={message.id} />
        </div>
      )}
      {message.status === "failed" && message.error !== null && (
        <PartSlot part="reply.problem" when={whenTarget} messageId={message.id}>
          <ReplyProblem error={message.error} message={message} isLatest={isLast} />
        </PartSlot>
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

  const touchStyle = canSwipe ? ({ touchAction: "pan-y" } as const) : undefined;
  const touchHandlers = {
    onTouchStart: (event: React.TouchEvent) => {
      const touch = event.touches[0];
      swipe.current =
        touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      if (actionsHidden && touch && event.touches.length === 1) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = setTimeout(() => setMenuSheetOpen(true), 520);
      }
    },
    onTouchMove: () => clearTimeout(longPressTimer.current),
    onTouchEnd,
    onContextMenu: actionsHidden
      ? (event: React.MouseEvent) => {
          event.preventDefault();
          setMenuSheetOpen(true);
        }
      : undefined,
  };

  const wrapperAttrs = useMemo(
    () => ({
      "data-role": message.role,
      "data-latest": isLast ? "true" : undefined,
      "data-character": member?.characterId ?? undefined,
      "data-style": chatStyle,
    }),
    [message.role, isLast, member?.characterId, chatStyle],
  );

  const alignClass =
    look.align === "center"
      ? "items-center text-center"
      : look.align === "right"
        ? "items-end"
        : look.align === "left"
          ? "items-start"
          : undefined;

  const boxWidthClass = look.width ? WIDTH_BUBBLE[look.width] : "";

  /* ── Style 1: Bubbles (Default Cozy Messenger Sanctuary) ── */
  let rendered: React.ReactNode;
  if (chatStyle === "bubbles") {
    if (isUser) {
      rendered = (
        <article
          ref={rootRef}
          aria-label={`${name}, message`}
          style={touchStyle}
          className={cx("group flex flex-col items-end", alignClass)}
          {...touchHandlers}
        >
          <div
            className={cx(
              "flex max-w-[min(86%,54ch)] items-end gap-2",
              look.width === "full" && "w-full max-w-full",
              boxWidthClass,
            )}
          >
            <div className="min-w-0 flex-1">
              {(look.showName || message.status === "stopped") && (
                <div className="mb-0.5 flex items-center justify-end gap-1.5 px-1 font-sans">
                  {look.showName && (
                    <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
                      <span className="text-xs font-medium text-muted">{name}</span>
                    </PartSlot>
                  )}
                  {message.status === "stopped" && (
                    <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                      Stopped
                    </span>
                  )}
                </div>
              )}
              <div
                style={look.boxStyle}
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
            {look.showPortrait && (
              <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
                <Avatar
                  name={name}
                  hash={member?.avatarHash}
                  className="mb-7.5 hidden size-7 text-xs sm:flex"
                />
              </PartSlot>
            )}
          </div>
        </article>
      );
    } else {
      rendered = (
        <article
          ref={rootRef}
          aria-label={`${name}, message`}
          style={touchStyle}
          className={cx("group flex items-start gap-2.5 md:gap-3", alignClass)}
          {...touchHandlers}
        >
          {look.showPortrait && (
            <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
              <Portrait
                name={name}
                hash={member?.avatarHash}
                className="mt-4.5 w-8 rounded-lg md:w-9"
                letterClassName="text-xs md:text-sm"
              />
            </PartSlot>
          )}
          <div
            className={cx(
              "min-w-0 max-w-[min(90%,62ch)] flex-1",
              look.width === "full" && "max-w-full",
              boxWidthClass,
            )}
          >
            {(look.showName || message.status === "stopped") && (
              <div className="mb-0.5 flex items-center gap-2 px-0.5 font-sans">
                {look.showName && (
                  <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
                    <span className="text-xs font-semibold text-muted">{name}</span>
                  </PartSlot>
                )}
                {message.status === "stopped" && (
                  <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                    Stopped
                  </span>
                )}
              </div>
            )}
            <div
              style={look.boxStyle}
              className="rounded-2xl rounded-tl-sm border border-hairline bg-card px-4 py-3 shadow-[var(--shadow-card)]"
            >
              {body}
            </div>
            {footer}
            {extras}
          </div>
        </article>
      );
    }
  } else if (chatStyle === "novel") {
    /* ── Style 2: Novel (Editorial Book Flow) ── */
    rendered = (
      <article
        ref={rootRef}
        aria-label={`${name}, message`}
        style={touchStyle || look.boxStyle ? { ...touchStyle, ...look.boxStyle } : undefined}
        className={cx(
          "group py-1.5",
          isUser && "my-0.5 rounded-r-xl border-l-2 border-primary/55 bg-surface/55 py-2 pr-3 pl-4",
          look.align === "center" && "text-center",
          look.align === "right" && "ml-auto",
          boxWidthClass,
        )}
        {...touchHandlers}
      >
        {(look.showPortrait || look.showName || message.status === "stopped") && (
          <div className="mb-1 flex items-center gap-2 font-sans">
            {look.showPortrait && (
              <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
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
              </PartSlot>
            )}
            {look.showName && (
              <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
                <span className="text-xs font-semibold tracking-wide text-muted">{name}</span>
              </PartSlot>
            )}
            {message.status === "stopped" && (
              <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                Stopped
              </span>
            )}
          </div>
        )}
        {body}
        {footer}
        {extras}
      </article>
    );
  } else {
    /* ── Style 3: Tavern Script (Compact Group RP) ── */
    rendered = (
      <article
        ref={rootRef}
        aria-label={`${name}, message`}
        style={touchStyle || look.boxStyle ? { ...touchStyle, ...look.boxStyle } : undefined}
        className={cx(
          "group flex items-start gap-2.5 rounded-xl px-2.5 py-1.5 md:px-3",
          isUser ? "bg-surface/65" : "border-b border-hairline/60 last:border-b-0",
          look.align === "center" && "text-center",
          look.align === "right" && "ml-auto",
          boxWidthClass,
        )}
        {...touchHandlers}
      >
        {look.showPortrait && (
          <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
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
          </PartSlot>
        )}
        <div className="min-w-0 flex-1">
          {(look.showName || message.status === "stopped") && (
            <div className="mb-0.5 flex items-center gap-2 font-sans">
              {look.showName && (
                <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
                  <span
                    className={cx(
                      "text-xs font-semibold",
                      isUser ? "text-primary/90" : "text-text/85",
                    )}
                  >
                    {name}
                  </span>
                </PartSlot>
              )}
              {message.status === "stopped" && (
                <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-muted">
                  Stopped
                </span>
              )}
            </div>
          )}
          {body}
          {footer}
          {extras}
        </div>
      </article>
    );
  }

  return (
    <>
      <PartSlot
        part="message"
        when={whenTarget}
        messageId={message.id}
        wrapperAttrs={wrapperAttrs}
        lazy
      >
        {rendered}
      </PartSlot>
      {actionsHidden && (
        <MessageActionSheet
          isOpen={menuSheetOpen}
          onClose={() => setMenuSheetOpen(false)}
          title={name}
          items={fallbackMenuItems}
        />
      )}
    </>
  );
});

function Parts({
  message,
  chatId,
  isStreaming,
  whenTarget,
  marks,
}: {
  message: StoredMessage;
  chatId: string;
  isStreaming: boolean;
  whenTarget: WhenTarget;
  marks: ResolvedMark[];
}) {
  const pictures = message.parts.flatMap((part) => (part.type === "image" ? [part] : []));
  const isDrawn = message.parts.some((part) => part.type === "addon" && part.view);
  const hasWords = message.parts.some((part) => part.type === "text" && part.text.trim());
  let textStart = 0;
  return (
    <div className="min-w-0 break-words">
      {message.parts.map((part, index) => {
        const key = `${message.id}-${index}`;
        const isLastPart = index === message.parts.length - 1;
        if (part.type === "text" && isDrawn) return null;
        if (part.type === "text") {
          const sliceLen = part.text.length;
          const partMarks = marks
            .filter((m) => m.end > textStart && m.start < textStart + sliceLen)
            .map((m) => ({
              ...m,
              start: Math.max(0, m.start - textStart),
              end: Math.min(sliceLen, m.end - textStart),
            }));
          textStart += sliceLen;
          return part.text ? (
            <Prose
              key={key}
              text={part.text}
              isStreaming={isStreaming && isLastPart}
              marks={partMarks}
              chatId={chatId}
              messageId={message.id}
            />
          ) : null;
        }
        if (part.type === "thinking") {
          return (
            <PartSlot key={key} part="reply.thinking" when={whenTarget} messageId={message.id}>
              <Thinking text={part.text} isLive={isStreaming && isLastPart} />
            </PartSlot>
          );
        }
        if (part.type === "tool_call") {
          return <ToolPill key={key} part={part} chatId={chatId} messageId={message.id} />;
        }
        if (part.type === "addon" && part.view) {
          return (
            <AddonView
              key={key}
              addonId={part.addonId}
              messageId={message.id}
              view={part.view as View}
              onAction={async (action: Action) => {
                await ask("addons.messageAction", {
                  addonId: part.addonId,
                  chatId,
                  messageId: message.id,
                  action,
                });
              }}
            />
          );
        }
        return null;
      })}
      {pictures.length > 0 && (
        <PartSlot
          part="message.picture"
          when={whenTarget}
          messageId={message.id}
          className="my-2 flex flex-wrap gap-2"
        >
          {pictures.map((picture) => (
            <Picture key={picture.hash} hash={picture.hash} alt={picture.alt} />
          ))}
        </PartSlot>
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
