import { type CastMember, type ChatStyle, type StoredMessage, withoutCues } from "@thelazyinn/core";
import type { Action, Look, View } from "@thelazyinn/sdk";
import { AnimatePresence } from "motion/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { isHandheld } from "../../lib/sizes";
import { Button, cx, TextArea } from "../../ui/controls";
import { Avatar, Portrait } from "../../ui/layout";
import {
  LOSE_CHANGES,
  menuGroups,
  type Point,
  PointMenu,
  Sheet,
  useFeedback,
} from "../../ui/overlays";
import { timing } from "../../ui/timing";
import {
  PartSlot,
  type ResolvedMark,
  useHasPartRules,
  useIsNear,
  useIsPartHidden,
  useMessageMarks,
  useResolvedLook,
  type WhenTarget,
} from "../addons/AddonDraw";
import { AddonView } from "../addons/AddonView";
import { MessagePictures } from "../pictures/MessagePictures";
import { MessageReading } from "../voice/MessageReading";
import { Activity, useIsDrawnTool } from "./Activity";
import { AddonButtons } from "./AddonBits";
import { rawTextOf, textOf, useActions } from "./actions";
import { type Held, HoldMenu } from "./HoldMenu";
import { useBuzz } from "./haptics";
import { MessageActions, type Other, readyItems, useMessageMenuItems } from "./MessageActions";
import { InkDots, Picture } from "./MessageParts";
import { Prose } from "./Prose";
import { ReplyProblem } from "./ReplyProblem";
import { segmentsOf } from "./segments";
import { ToolPill } from "./ToolPill";
import { Versions } from "./Versions";

export type MessageProps = {
  message: StoredMessage;
  member: CastMember | undefined;
  /** The last message of the story. */
  isLast: boolean;
  isLastUser: boolean;
  isBusy: boolean;
  isStart: boolean;
  others: Other[];
  /** Several characters speak here, so each needs a name. */
  isInGroup: boolean;
};

const SWIPE = 70;
const HOLD_AFTER = 450;
const HOLD_SLACK = 10;

let slide: { id: string; from: number; height: number; at: number } | null = null;

function useVersionSlide(id: string) {
  useLayoutEffect(() => {
    const hint = slide;
    if (!hint || hint.id !== id || Date.now() - hint.at > 3000) return;
    slide = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const row = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    row?.animate(
      [
        {
          opacity: 0,
          transform: `translateX(${hint.from * 28}px)`,
          height: `${hint.height}px`,
          overflow: "clip",
        },
        { opacity: 1, transform: "none", height: `${row.offsetHeight}px`, overflow: "clip" },
      ],
      timing("pop"),
    );
  }, [id]);
}

const WIDTH_BUBBLE: Record<NonNullable<Look["width"]>, string> = {
  narrow: "max-w-[min(72%,40ch)]",
  normal: "",
  full: "w-full max-w-full",
};

export const MessageItem = memo(function MessageItem({
  message,
  member,
  isLast,
  isLastUser,
  isBusy,
  isStart,
  others,
  isInGroup,
}: MessageProps) {
  const actions = useActions();
  const buzz = useBuzz();
  const [held, setHeld] = useState<Held | null>(null);
  const [isSelecting, setSelecting] = useState(false);
  const closeHold = useCallback(() => setHeld(null), []);
  useVersionSlide(message.id);
  const chatStyle: ChatStyle = useSettings()?.chatStyle ?? "bubbles";
  const [isEditing, setEditing] = useState(false);
  const [menuAt, setMenuAt] = useState<Point | null>(null);
  const isTouch = isHandheld();
  const [isNear, rootRef] = useIsNear();
  const isUser = message.role === "user";
  const isLatestReply = isLast && message.role === "assistant" && message.parentMessageId !== null;
  const isStreaming = message.status === "streaming";
  const addon = message.parts.find((part) => part.type === "addon");
  const name = addon?.name ?? member?.name ?? (isUser ? "You" : "Narrator");
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const didHold = useRef(false);
  useEffect(() => () => clearTimeout(longPressTimer.current), []);
  const canSwipe = message.versionCount > 1;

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
  const isBodyDrawn = useHasPartRules("message.body", whenTarget);
  const isNameDrawn = useHasPartRules("message.name", whenTarget);
  const isPortraitDrawn = useHasPartRules("message.portrait", whenTarget);
  const plainText = textOf(message);
  const marks = useMessageMarks({
    text: plainText,
    when: whenTarget,
    isStreaming,
    isVisible: isNear || isLast,
  });

  const menuItems = useMessageMenuItems({
    message,
    actions,
    isBusy,
    isLatest: isLast,
    isLastUser,
    isStart,
    others,
    onEdit: () => setEditing(true),
  });

  const pick = (index: number) => {
    const id = message.versionIds[index];
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(message.id)}"]`,
    );
    if (id && row) {
      slide = {
        id,
        from: index > message.versionIndex ? 1 : -1,
        height: row.offsetHeight,
        at: Date.now(),
      };
    }
    actions.pick(message, index);
  };
  const canContinue = isLatestReply && message.status === "complete" && plainText.length > 0;
  const peek = member?.characterId ? () => actions.peek(member) : undefined;
  const activity = !isEditing && (
    <Activity message={message} chatId={actions.chatId} whenTarget={whenTarget} />
  );
  const onTouchEnd = (event: React.TouchEvent) => {
    clearTimeout(longPressTimer.current);
    const from = swipe.current;
    swipe.current = null;
    const touch = event.changedTouches[0];
    if (!from || !touch || isBusy || !canSwipe || window.getSelection()?.toString()) return;
    const dx = touch.clientX - from.x;
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(touch.clientY - from.y) * 2) return;
    const next = message.versionIndex + (dx < 0 ? 1 : -1);
    if (next < 0 || next >= message.versionCount) return;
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
      <div data-words style={look.bodyStyle}>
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

  const voice = <MessageReading messageId={message.id} hasBox={chatStyle === "bubbles"} />;
  // An addon that draws the message body gets the whole reply in one piece.
  const reply =
    isUser || isEditing || isBodyDrawn ? null : (
      <Reply
        message={message}
        chatId={actions.chatId}
        isStreaming={isStreaming}
        whenTarget={whenTarget}
        marks={marks}
        look={look}
        isBubble={chatStyle === "bubbles"}
        after={voice}
      />
    );

  const isBubbles = chatStyle === "bubbles";
  // A page and a script have no room between lines, so with a mouse only the newest reply gets a
  // row there. A finger can't hover, so there every message has one.
  const hasFooterRow =
    !isStreaming && (isTouch || ((canSwipe || isLatestReply) && (isBubbles || isLast)));
  const hasOnlyMore = isTouch && !isLast;
  const versions = (
    <PartSlot part="message.versions" when={whenTarget} messageId={message.id} lazy>
      <Versions
        index={message.versionIndex}
        count={message.versionCount}
        isDisabled={isBusy}
        onPick={pick}
        onWriteNew={isLatestReply ? () => pick(message.versionCount) : undefined}
        onContinue={canContinue ? () => actions.continueReply(message) : undefined}
      />
    </PartSlot>
  );
  const messageActions = (className?: string) => (
    <PartSlot part="message.actions" when={whenTarget} messageId={message.id} lazy>
      <MessageActions
        message={message}
        actions={actions}
        isBusy={isBusy}
        isLatest={isLast}
        isLastUser={isLastUser}
        isStart={isStart}
        others={others}
        onEdit={() => setEditing(true)}
        isInRow={hasFooterRow}
        isShort={hasOnlyMore}
        className={className}
      />
    </PartSlot>
  );
  const footer =
    isEditing || (isTouch && isStreaming) ? null : !hasFooterRow ? (
      <div className="relative z-10 h-0 font-sans">
        <div
          className={cx(
            "absolute -top-2.5 right-2 flex items-center",
            !isBubbles &&
              message.versionCount > 1 &&
              "rounded-button border border-hairline bg-card opacity-0 shadow-[var(--shadow-card)] transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-popup-open]]:opacity-100",
          )}
        >
          {!isBubbles && message.versionCount > 1 && !isStreaming ? (
            <>
              {versions}
              {messageActions()}
            </>
          ) : (
            messageActions(
              "rounded-button border border-hairline bg-card shadow-[var(--shadow-card)] max-md:opacity-0 max-md:group-focus-within:opacity-100 max-md:group-hover:opacity-100 max-md:has-[[data-popup-open]]:opacity-100",
            )
          )}
        </div>
      </div>
    ) : (
      <div
        className={cx(
          "mt-0.5 flex min-h-7 items-center gap-2 font-sans",
          isBubbles && isUser ? "justify-end" : "justify-between",
          !isBubbles && "-ml-1.5",
          !isBubbles && hasOnlyMore && "-mt-1.5 -mb-2",
        )}
      >
        {versions}
        {messageActions()}
      </div>
    );

  const extras = (
    <>
      <MessagePictures chatId={actions.chatId} messageId={message.id} />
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
      clearTimeout(longPressTimer.current);
      didHold.current = false;
      const target = event.target as Element;
      if (
        !touch ||
        event.touches.length !== 1 ||
        isEditing ||
        isStreaming ||
        target.closest("button, a, input, textarea, summary, iframe, [role=dialog]")
      )
        return;
      const article = event.currentTarget as HTMLElement;
      longPressTimer.current = setTimeout(() => {
        const element =
          target.closest<HTMLElement>("[data-hold]") ??
          article.querySelector<HTMLElement>("[data-hold]") ??
          article;
        if (!plainText && menuGroups(readyItems(menuItems)).length === 0) return;
        didHold.current = true;
        swipe.current = null;
        buzz(12);
        setHeld({ element, rect: element.getBoundingClientRect(), alignEnd: isUser });
      }, HOLD_AFTER);
    },
    onTouchMove: (event: React.TouchEvent) => {
      const from = swipe.current;
      const touch = event.touches[0];
      if (from && touch && Math.hypot(touch.clientX - from.x, touch.clientY - from.y) < HOLD_SLACK)
        return;
      clearTimeout(longPressTimer.current);
    },
    onTouchCancel: () => {
      clearTimeout(longPressTimer.current);
      swipe.current = null;
      didHold.current = false;
    },
    onTouchEnd: (event: React.TouchEvent) => {
      if (didHold.current) {
        didHold.current = false;
        if (event.cancelable) event.preventDefault();
        return;
      }
      onTouchEnd(event);
    },
    onContextMenu: (event: React.MouseEvent) => {
      if (isEditing) return;
      if (isTouch) return event.preventDefault();
      // The browser's own menu copies a selection, opens links and saves pictures.
      const isOwn = (event.target as Element).closest("a, img, input, textarea, iframe");
      if (isOwn || isStreaming || window.getSelection()?.toString()) return;
      event.preventDefault();
      setMenuAt({ x: event.clientX, y: event.clientY });
    },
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

  const stoppedTag = message.status === "stopped" && (
    <span className="rounded-part bg-accent px-2 py-0.5 font-sans text-tiny text-muted">
      Stopped
    </span>
  );
  // On a page and in a script the name is part of the story's text, and opens the character.
  const nameTag = (className: string) => (
    <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
      <NameTag
        name={name}
        onPeek={peek}
        className={cx(
          "font-reading leading-[var(--inn-line-height)] [font-size:var(--inn-text-size)]",
          isUser ? "text-primary" : "text-who",
          className,
        )}
      />
    </PartSlot>
  );
  // Neither has pictures of people, unless an addon draws one.
  const drawnPortrait = look.showPortrait && isPortraitDrawn && (
    <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
      {null}
    </PartSlot>
  );

  /* ── Style 1: Bubbles (Default Cozy Messenger Sanctuary) ── */
  let rendered: React.ReactNode;
  if (chatStyle === "bubbles") {
    if (isUser) {
      rendered = (
        <article
          ref={rootRef}
          aria-label={`${name}, message`}
          style={touchStyle}
          className={cx("inn-holdable group flex flex-col items-end", alignClass)}
          {...touchHandlers}
        >
          <div
            className={cx(
              "flex max-w-[min(94%,54ch)] items-end gap-2 md:max-w-[min(86%,54ch)]",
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
                    <span className="rounded-part bg-accent px-2 py-0.5 text-tiny text-muted">
                      Stopped
                    </span>
                  )}
                </div>
              )}
              <div
                data-hold
                style={look.boxStyle}
                className={cx(
                  "relative isolate rounded-card rounded-br-tail border border-bubble-user-line bg-bubble-user px-4 py-2.5 shadow-[var(--shadow-card)] touch:py-3",
                  isEditing && "w-[min(86vw,54ch)]",
                )}
              >
                {body}
                {!isEditing && voice}
              </div>
              {footer}
              {extras}
            </div>
            {look.showPortrait && (
              <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
                <Avatar
                  name={name}
                  hash={member?.avatarHash}
                  className={cx("hidden size-7 text-xs sm:flex", hasFooterRow ? "mb-7.5" : "mb-1")}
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
          className={cx("inn-holdable group relative flex items-start md:gap-3", alignClass)}
          {...touchHandlers}
        >
          {look.showPortrait && (
            <PartSlot part="message.portrait" when={whenTarget} messageId={message.id} lazy>
              <Peekable
                name={name}
                onPeek={peek}
                className="max-md:absolute max-md:top-0 max-md:left-0 md:relative md:mt-4.5"
              >
                <Portrait
                  name={name}
                  hash={member?.avatarHash}
                  className={cx(
                    "w-6 rounded-tail max-md:aspect-square md:w-9 md:rounded-part",
                    isStreaming && "inn-breathing",
                  )}
                  letterClassName="text-xs pointer-fine:text-sm"
                />
              </Peekable>
            </PartSlot>
          )}
          <div
            className={cx(
              "min-w-0 flex-1 md:max-w-[min(90%,62ch)]",
              look.showPortrait && !look.showName && message.status !== "stopped" && "max-md:pt-7",
              look.width === "full" && "md:max-w-full",
              boxWidthClass,
            )}
          >
            {(look.showName || message.status === "stopped") && (
              <div
                className={cx(
                  "mb-0.5 flex items-center gap-2 px-0.5 font-sans",
                  look.showPortrait && "max-md:mb-1 max-pointer-fine:min-h-6 max-md:pl-8",
                )}
              >
                {look.showName && (
                  <PartSlot part="message.name" when={whenTarget} messageId={message.id} lazy>
                    <span className="text-xs font-semibold text-who">{name}</span>
                  </PartSlot>
                )}
                {message.status === "stopped" && (
                  <span className="rounded-part bg-accent px-2 py-0.5 text-tiny text-muted">
                    Stopped
                  </span>
                )}
              </div>
            )}
            {reply ?? (
              <>
                {activity}
                <div data-hold style={look.boxStyle} className={cx(BUBBLE, "rounded-tl-tail")}>
                  {body}
                  {!isEditing && voice}
                </div>
              </>
            )}
            {footer}
            {extras}
          </div>
        </article>
      );
    }
  } else if (chatStyle === "novel") {
    /* ── Style 2: Novel. A page of a book: the other side's words are the text, and the reader's
       own are set in from both edges. Names only appear when more than one character speaks. ── */
    const showsName =
      look.showName && ((isInGroup && !isUser) || addon !== undefined || isNameDrawn);
    rendered = (
      <article
        ref={rootRef}
        aria-label={`${name}, message`}
        style={touchStyle || look.boxStyle ? { ...touchStyle, ...look.boxStyle } : undefined}
        className={cx(
          "inn-holdable inn-novel group relative flow-root py-1",
          isUser && !look.boxStyle && "mx-6 md:mx-12",
          look.boxStyle && "rounded-control border border-transparent px-4 py-3",
          opensWithLetter(message, plainText) && !isEditing && "inn-opening",
          look.align === "center" && "text-center",
          look.align === "right" && "ml-auto",
          boxWidthClass,
        )}
        {...touchHandlers}
      >
        {drawnPortrait}
        {(showsName || message.status === "stopped") && (
          <div className="mb-1 flex items-baseline gap-2">
            {showsName && nameTag("text-[0.93em] italic")}
            {stoppedTag}
          </div>
        )}
        {reply ?? (
          <>
            {activity}
            {body}
            {!isEditing && voice}
          </>
        )}
        {footer}
        {extras}
      </article>
    );
  } else {
    /* ── Style 3: Tavern Script. A play: names in a column of their own, speech lined up beside
       them. A phone has no room for the column, so the speech hangs under the name instead. ── */
    rendered = (
      <article
        ref={rootRef}
        aria-label={`${name}, message`}
        style={touchStyle || look.boxStyle ? { ...touchStyle, ...look.boxStyle } : undefined}
        className={cx(
          "inn-holdable inn-script group relative py-1.5 md:grid md:grid-cols-[var(--script-names)_minmax(0,1fr)] md:gap-x-5",
          look.boxStyle &&
            "rounded-control border border-transparent px-3 py-2 touch:px-4 touch:py-3",
          look.align === "center" && "text-center",
          look.align === "right" && "ml-auto",
          boxWidthClass,
        )}
        {...touchHandlers}
      >
        <div className="flex min-w-0 items-baseline gap-2 max-md:mb-0.5 md:flex-col md:items-start md:gap-1">
          {drawnPortrait}
          {look.showName && nameTag("font-semibold")}
          {stoppedTag}
        </div>
        <div className="min-w-0 max-md:pl-4">
          {reply ?? (
            <>
              {activity}
              {body}
              {!isEditing && voice}
            </>
          )}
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
      <AnimatePresence>
        {held && (
          <HoldMenu
            held={held}
            items={readyItems(menuItems)}
            onSelectText={plainText ? () => setSelecting(true) : undefined}
            onClose={closeHold}
          />
        )}
      </AnimatePresence>
      <Sheet isOpen={isSelecting} onClose={() => setSelecting(false)} title="Select text">
        <p className="select-text whitespace-pre-wrap break-words font-reading text-base leading-relaxed [-webkit-user-select:text]">
          {plainText}
        </p>
      </Sheet>
      {!isTouch && (
        <PointMenu at={menuAt} items={readyItems(menuItems)} onClose={() => setMenuAt(null)} />
      )}
    </>
  );
});

function Peekable({
  name,
  onPeek,
  className,
  children,
}: {
  name: string;
  onPeek: (() => void) | undefined;
  className?: string;
  children: React.ReactNode;
}) {
  if (!onPeek) return <span className={cx("flex shrink-0", className)}>{children}</span>;
  return (
    <button
      type="button"
      aria-label={`Look at ${name}`}
      onClick={onPeek}
      className={cx(
        "flex shrink-0 rounded-part after:absolute after:-inset-1 touch:after:-inset-2.5 transition-transform duration-(--inn-time-pop) ease-spring hover:scale-105 active:scale-95",
        className,
      )}
    >
      {children}
    </button>
  );
}

function NameTag({
  name,
  onPeek,
  className,
}: {
  name: string;
  onPeek: (() => void) | undefined;
  className: string;
}) {
  if (!onPeek) return <span className={cx("wrap-anywhere", className)}>{name}</span>;
  return (
    <button
      type="button"
      aria-label={`Look at ${name}`}
      onClick={onPeek}
      className={cx(
        "relative min-w-0 wrap-anywhere text-left underline touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-2 decoration-transparent underline-offset-3 transition-colors hover:decoration-current",
        className,
      )}
    >
      {name}
    </button>
  );
}

/** Whether a story's first words are long enough to start with a large letter. */
function opensWithLetter(message: StoredMessage, text: string): boolean {
  if (message.parentMessageId !== null || message.role !== "assistant") return false;
  const first = text.trimStart().split(/\n/, 1)[0] ?? "";
  return first.length > 160 && /^[*_"“”'‘]*\p{L}/u.test(first);
}

const BUBBLE =
  "relative isolate rounded-card border border-bubble-who-line bg-bubble-who px-4 py-3 shadow-[var(--shadow-card)]";

/** A reply in the order it happened: words, what the AI did in between, and what addons drew. */
function Reply({
  message,
  chatId,
  isStreaming,
  whenTarget,
  marks,
  look,
  isBubble,
  after,
}: {
  message: StoredMessage;
  chatId: string;
  isStreaming: boolean;
  whenTarget: WhenTarget;
  marks: ResolvedMark[];
  look: ReturnType<typeof useResolvedLook>;
  isBubble: boolean;
  /** Goes inside the last box, under its words. */
  after: React.ReactNode;
}) {
  const isShown = useIsDrawnTool();
  const isThinkingHidden = useIsPartHidden("reply.thinking", whenTarget);
  const segments = segmentsOf(message.parts, { isShown, isThinkingHidden });
  const box = (key: string, isFirst: boolean, children: React.ReactNode, isLast = false) =>
    isBubble ? (
      <div
        key={key}
        data-hold
        style={look.boxStyle}
        className={cx(BUBBLE, isFirst && "rounded-tl-tail")}
      >
        <div data-part="message.body" style={look.bodyStyle}>
          {children}
        </div>
        {isLast && after}
      </div>
    ) : (
      <div key={key} data-hold>
        <div data-part="message.body" style={look.bodyStyle}>
          {children}
        </div>
        {isLast && after}
      </div>
    );
  const frame = cx(
    "w-fit max-w-full border border-hairline px-3.5 py-2.5",
    isBubble
      ? "rounded-card bg-card shadow-[var(--shadow-card)]"
      : "my-1 rounded-control bg-surface/70",
  );
  const firstBox = segments.findIndex((one) => one.kind !== "activity");
  const lastWords = segments.findLastIndex((one) => one.kind === "words");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {segments.map((segment, at) => {
        const key = `${segment.kind}-${segment.indexes[0]}`;
        if (segment.kind === "activity") {
          return (
            <Activity
              key={key}
              message={message}
              indexes={segment.indexes}
              chatId={chatId}
              whenTarget={whenTarget}
            />
          );
        }
        if (segment.kind === "shown") {
          const part = message.parts[segment.indexes[0] ?? -1];
          return part?.type === "tool_call" ? (
            <ToolPill
              key={part.id}
              part={part}
              chatId={chatId}
              messageId={message.id}
              frame={frame}
            />
          ) : null;
        }
        return box(
          key,
          at === firstBox,
          <Parts
            message={message}
            indexes={segment.indexes}
            chatId={chatId}
            isStreaming={isStreaming}
            whenTarget={whenTarget}
            marks={marks}
          />,
          at === lastWords,
        );
      })}
      {isStreaming &&
        segments.at(-1)?.kind !== "words" &&
        box("waiting", firstBox < 0, <InkDots />)}
    </div>
  );
}

function Parts({
  message,
  indexes,
  chatId,
  isStreaming,
  whenTarget,
  marks,
}: {
  message: StoredMessage;
  /** Only draw these parts, and leave tools and the waiting dots to the caller. */
  indexes?: readonly number[];
  chatId: string;
  isStreaming: boolean;
  whenTarget: WhenTarget;
  marks: ResolvedMark[];
}) {
  const isDrawnTool = useIsDrawnTool();
  const isIn = (index: number) => !indexes || indexes.includes(index);
  const pictures = message.parts.flatMap((part, index) =>
    part.type === "image" && isIn(index) ? [part] : [],
  );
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
          const text = withoutCues(part.text, isStreaming && isLastPart);
          const sliceLen = text.length;
          const partMarks = marks
            .filter((m) => m.end > textStart && m.start < textStart + sliceLen)
            .map((m) => ({
              ...m,
              start: Math.max(0, m.start - textStart),
              end: Math.min(sliceLen, m.end - textStart),
            }));
          // `textOf` joins text parts with a newline, and marks are found in that.
          textStart += sliceLen + 1;
          return text && isIn(index) ? (
            <Prose
              key={key}
              text={text}
              allowImages={
                message.role === "assistant" && message.parentMessageId === null && !isStreaming
              }
              isStreaming={isStreaming && isLastPart}
              marks={partMarks}
              chatId={chatId}
              messageId={message.id}
            />
          ) : null;
        }
        if (part.type === "addon" && part.view && isIn(index)) {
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
      {message.parts.map((part) =>
        !indexes && part.type === "tool_call" && isDrawnTool(part) ? (
          <ToolPill key={part.id} part={part} chatId={chatId} messageId={message.id} />
        ) : null,
      )}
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
      {!indexes && isStreaming && !hasWords && <InkDots />}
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
  const { confirm } = useFeedback();
  const before = rawTextOf(message);
  const [text, setText] = useState(before);
  const [isBusy, setBusy] = useState(false);
  const cancel = async () => {
    if (text === before || (await confirm(LOSE_CHANGES))) onClose();
  };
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
        className="font-reading text-[length:var(--inn-input-size)] leading-[var(--inn-line-height)]"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && void cancel()}
      />
      <div className="flex flex-wrap justify-end gap-1.5">
        <Button look="quiet" size="sm" onClick={() => void cancel()}>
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
