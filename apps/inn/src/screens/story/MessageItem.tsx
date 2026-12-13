import type { CastMember, StoredMessage } from "@thelazyinn/core";
import type { View } from "@thelazyinn/sdk";
import { memo, useRef, useState } from "react";
import { Button, cx, TextArea } from "../../ui/controls";
import { Avatar } from "../../ui/layout";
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

  return (
    <article
      aria-label={`${name}, message`}
      className={cx(
        "group relative flex gap-3 rounded-2xl px-2 py-3 md:px-3",
        isUser && "bg-card/50",
      )}
      style={canSwipe ? { touchAction: "pan-y" } : undefined}
      onTouchStart={(event) => {
        const touch = event.touches[0];
        swipe.current =
          touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      }}
      onTouchEnd={onTouchEnd}
    >
      <Avatar name={name} hash={member?.avatarHash} className="mt-0.5 size-9" />
      <div className="min-w-0 flex-1">
        <p className="pr-24 font-sans text-sm font-semibold text-muted md:pr-20">
          {name}
          {message.status === "stopped" && <span className="ml-2 font-normal">Stopped</span>}
        </p>
        {isEditing ? (
          <Editor
            message={message}
            onClose={() => setEditing(false)}
            onSave={(text, resend) => actions.edit(message, text, resend)}
          />
        ) : (
          <Parts message={message} isStreaming={isStreaming} />
        )}
        {canSwipe && !isEditing && !isStreaming && (
          <Versions
            index={message.versionIndex}
            count={message.versionCount}
            canWriteNew={isLatestReply}
            isDisabled={isBusy}
            onPick={pick}
          />
        )}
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
            <Button onClick={() => actions.continueReply(message)}>Continue</Button>
          </div>
        )}
      </div>
      {!isEditing && (
        <MessageActions
          message={message}
          actions={actions}
          isBusy={isBusy}
          isLatest={isLast}
          isStart={isStart}
          others={others}
          onEdit={() => setEditing(true)}
        />
      )}
    </article>
  );
});

function Parts({ message, isStreaming }: { message: StoredMessage; isStreaming: boolean }) {
  const pictures = message.parts.flatMap((part) => (part.type === "image" ? [part] : []));
  const isDrawn = message.parts.some((part) => part.type === "addon" && part.view);
  const hasWords = message.parts.some((part) => part.type === "text" && part.text.trim());
  return (
    <div
      className="mt-1 min-w-0 break-words"
      style={{ fontSize: "var(--inn-text-size)", lineHeight: 1.7 }}
    >
      {message.parts.map((part, index) => {
        // Parts only grow at the end, so their place is their identity.
        const key = `${message.id}-${index}`;
        const isLastPart = index === message.parts.length - 1;
        // Where an addon draws its message, the words are only for the AI and for exports.
        if (part.type === "text" && isDrawn) return null;
        if (part.type === "text") return part.text ? <Prose key={key} text={part.text} /> : null;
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
    <div className="mt-2 flex flex-col gap-2 font-sans">
      <TextArea
        aria-label="Edit message"
        value={text}
        rows={6}
        autoFocus
        className="font-reading"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && onClose()}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
        {message.role === "user" && (
          <Button isBusy={isBusy} disabled={!text.trim()} onClick={() => void save(true)}>
            Save and send again
          </Button>
        )}
        <Button
          look="primary"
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
