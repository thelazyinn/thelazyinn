import type { StoredMessage } from "@thelazyinn/core";
import {
  Copy,
  Flag,
  GitFork,
  ImagePlus,
  MoreHorizontal,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Undo2,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { cx, IconButton } from "../../ui/controls";
import { Menu, type MenuItem, Sheet } from "../../ui/overlays";
import { player, readAloud, useReading } from "../voice/player";
import { useAddonItems } from "./AddonBits";
import { type StoryActions, textOf } from "./actions";

export type Other = { id: string; name: string };

export function useMessageMenuItems({
  message,
  actions,
  isBusy,
  isLatest,
  isLastUser,
  isStart,
  others,
  onEdit,
}: {
  message: StoredMessage;
  actions: StoryActions;
  isBusy: boolean;
  isLatest: boolean;
  isLastUser: boolean;
  isStart: boolean;
  others: Other[];
  onEdit: () => void;
}): MenuItem[] {
  const isReply = message.role === "assistant";
  const isStreaming = message.status === "streaming";
  const hasText = textOf(message).length > 0;
  const addonItems = useAddonItems("message.menu", actions.chatId, message.id);
  const settings = useSettings();
  const hasPainter = settings?.picturePainter != null;
  const isReading = useReading()?.id === message.id;
  return [
    hasText && { label: "Copy", icon: <Copy />, onSelect: () => actions.copy(message) },
    hasText &&
      (isReading
        ? { label: "Stop reading", icon: <VolumeX />, onSelect: player.stop }
        : settings?.speechModel
          ? { label: "Read aloud", icon: <Volume2 />, onSelect: () => readAloud(message.id) }
          : {
              label: "Read aloud",
              icon: <Volume2 />,
              hint: "Choose a voice in Settings first",
              onSelect: () => go("settings", "models", "voice"),
            }),
    { label: "Edit", icon: <Pencil />, isDisabled: isBusy || isStreaming, onSelect: onEdit },
    isLastUser && {
      label: "Take back",
      icon: <Undo2 />,
      hint: "Removes it and puts the words back in the box",
      isDisabled: isBusy || isStreaming,
      onSelect: actions.takeBack,
    },
    message.hasOriginal && {
      label: "Put back the original",
      icon: <RotateCcw />,
      isDisabled: isBusy || isStreaming,
      onSelect: () => actions.restore(message),
    },
    isReply && {
      label: "Write this reply again",
      icon: <RefreshCw />,
      hint: isLatest
        ? undefined
        : "Starts a new branch here; the messages after it stay in the older version",
      isDisabled: isBusy || isStreaming || message.parentMessageId === null,
      onSelect: () => actions.regenerate(message),
    },
    ...(isReply && !isBusy
      ? others
          .filter((other) => other.id !== message.participantId)
          .map(
            (other): MenuItem => ({
              label: `Write it again as ${other.name}`,
              icon: <UserRound />,
              onSelect: () => actions.regenerate(message, other.id),
            }),
          )
      : []),
    isReply &&
      isLatest && {
        label: "Continue this reply",
        icon: <Play />,
        isDisabled: isBusy || isStreaming,
        onSelect: () => actions.continueReply(message),
      },
    hasText &&
      !isStreaming &&
      (hasPainter
        ? {
            label: "Illustrate this moment",
            icon: <ImagePlus />,
            onSelect: () => actions.illustrate(message),
          }
        : {
            label: "Illustrate this moment",
            icon: <ImagePlus />,
            hint: "Choose a painter in Settings first",
            onSelect: () => go("settings", "models", "pictures"),
          }),
    ...addonItems,
    "line",
    {
      label: "New story from here",
      icon: <GitFork />,
      hint: "Copies the story up to this message",
      isDisabled: isBusy || isStreaming,
      onSelect: () => actions.fork(message),
    },
    isStart
      ? {
          label: "Let the AI read from the beginning",
          icon: <Flag />,
          isDisabled: isBusy,
          onSelect: () => actions.setStart(null),
        }
      : {
          label: "Start the AI's memory here",
          icon: <Flag />,
          hint: "The AI won't read anything before this message",
          isDisabled: isBusy || isStreaming,
          onSelect: () => actions.setStart(message),
        },
    "line",
    {
      label: "Delete…",
      icon: <Trash2 />,
      isDanger: true,
      isDisabled: isBusy || isStreaming,
      onSelect: () => actions.remove(message),
    },
  ];
}

export function MessageActionSheet({
  isOpen,
  onClose,
  title,
  items,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  items: MenuItem[];
}) {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title={title}>
      <div className="flex flex-col gap-1">
        {items.map((item, idx) => {
          if (!item || item === "line") {
            return <hr key={`sep-${String(idx)}`} className="my-1 border-line-soft" />;
          }
          return (
            <button
              key={item.label}
              type="button"
              disabled={item.isDisabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={cx(
                "flex min-h-10 items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-45",
                item.isDanger && "text-danger",
              )}
            >
              {item.icon && <span className="size-4 shrink-0 [&>svg]:size-4">{item.icon}</span>}
              <span className="min-w-0 flex-1">{item.label}</span>
              {item.hint && <span className="text-xs text-muted">{item.hint}</span>}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/**
 * Clean inline footer action bar (never overlaps prose on mobile or desktop).
 * Quietly tucked beneath each bubble/turn; revealed on hover/focus on desktop and softly visible on touch.
 */
export function MessageActions({
  message,
  actions,
  isBusy,
  isLatest,
  isLastUser,
  isStart,
  others,
  onEdit,
  isInRow,
  className,
}: {
  message: StoredMessage;
  actions: StoryActions;
  isBusy: boolean;
  isLatest: boolean;
  isLastUser: boolean;
  isStart: boolean;
  others: Other[];
  onEdit: () => void;
  /** Has a row of its own under the message, so nothing is covered and touch screens show it. */
  isInRow: boolean;
  className?: string;
}) {
  const isStreaming = message.status === "streaming";
  const hasText = textOf(message).length > 0;
  const canRead = useSettings()?.speechModel != null;
  const isReading = useReading()?.id === message.id;
  const items = useMessageMenuItems({
    message,
    actions,
    isBusy,
    isLatest,
    isLastUser,
    isStart,
    others,
    onEdit,
  });
  return (
    <div
      className={cx(
        "inline-flex items-center gap-0.5 opacity-75 transition-opacity duration-150 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:has-[[data-popup-open]]:opacity-100",
        isInRow
          ? "[@media(hover:none)]:opacity-75"
          : "[@media(hover:none)]:sr-only [@media(hover:none)]:focus-within:not-sr-only",
        className,
      )}
    >
      {hasText && (
        <IconButton
          label="Copy"
          size="xs"
          className={cx(!isInRow && "max-md:hidden")}
          onClick={() => actions.copy(message)}
        >
          <Copy />
        </IconButton>
      )}
      {hasText && canRead && (
        <IconButton
          label={isReading ? "Stop reading" : "Read aloud"}
          size="xs"
          className={cx(!isInRow && "max-md:hidden")}
          onClick={() => (isReading ? player.stop() : readAloud(message.id))}
        >
          {isReading ? <VolumeX /> : <Volume2 />}
        </IconButton>
      )}
      <IconButton
        label="Edit"
        size="xs"
        className={cx(!isInRow && "max-md:hidden")}
        disabled={isBusy || isStreaming}
        onClick={onEdit}
      >
        <Pencil />
      </IconButton>
      <Menu items={items}>
        <IconButton label="More for this message" size="xs">
          <MoreHorizontal />
        </IconButton>
      </Menu>
    </div>
  );
}
