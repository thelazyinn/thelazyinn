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
import { Menu, type MenuItem } from "../../ui/overlays";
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
  const isReading = useReading()?.id === message.id;
  const isOff = isBusy || isStreaming;
  return [
    hasText && { label: "Copy", icon: <Copy />, onSelect: () => actions.copy(message) },
    hasText &&
      (isReading
        ? { label: "Stop reading", icon: <VolumeX />, onSelect: player.stop }
        : {
            label: "Read aloud",
            icon: <Volume2 />,
            ...(settings?.speechModel
              ? { onSelect: () => readAloud(message.id) }
              : {
                  hint: "Choose a voice in Settings first",
                  needsSetup: true,
                  onSelect: () => go("settings", "voice"),
                }),
          }),
    { label: "Edit", icon: <Pencil />, isDisabled: isOff, onSelect: onEdit },
    hasText &&
      !isStreaming && {
        label: "Illustrate this moment",
        icon: <ImagePlus />,
        ...(settings?.picturePainter
          ? { onSelect: () => actions.illustrate(message) }
          : {
              hint: "Choose a painter in Settings first",
              needsSetup: true,
              onSelect: () => go("settings", "models", "pictures"),
            }),
      },
    ...addonItems,
    "line",
    isReply && {
      label: "Write this reply again",
      icon: <RefreshCw />,
      hint: isLatest
        ? undefined
        : "Starts a new branch here; the messages after it stay in the older version",
      isDisabled: isOff || message.parentMessageId === null,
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
        isDisabled: isOff,
        onSelect: () => actions.continueReply(message),
      },
    isLastUser && {
      label: "Take back",
      icon: <Undo2 />,
      hint: "Removes it and puts the words back in the box",
      isDisabled: isOff,
      onSelect: actions.takeBack,
    },
    message.hasOriginal && {
      label: "Put back the original",
      icon: <RotateCcw />,
      isDisabled: isOff,
      onSelect: () => actions.restore(message),
    },
    {
      label: "New story from here",
      icon: <GitFork />,
      hint: "Copies the story up to this message",
      isDisabled: isOff,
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
          isDisabled: isOff,
          onSelect: () => actions.setStart(message),
        },
    "line",
    {
      label: "Delete",
      icon: <Trash2 />,
      isDanger: true,
      isDisabled: isOff,
      onSelect: () => actions.remove(message),
    },
  ];
}

/**
 * The menu under a finger or the mouse has only what works right now. The More button keeps the
 * rest, so what isn't set up yet can still be found.
 */
export const readyItems = (items: readonly MenuItem[]): MenuItem[] =>
  items.filter((item) => !item || item === "line" || !(item.isDisabled || item.needsSetup));

/**
 * The buttons of one message: shown under the mouse on computers, and always on touch screens,
 * where every message has at least its More button.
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
  isShort,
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
  /** Has a row of its own under the message, so nothing is covered. */
  isInRow: boolean;
  /** Only the More button. */
  isShort: boolean;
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
        "inline-flex items-center gap-0.5 opacity-75 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:has-[[data-popup-open]]:opacity-100",
        "touch:opacity-100",
        className,
      )}
    >
      {hasText && !isShort && (
        <IconButton
          label="Copy"
          size="xs"
          className={cx(!isInRow && "max-md:hidden")}
          onClick={() => actions.copy(message)}
        >
          <Copy />
        </IconButton>
      )}
      {hasText && canRead && !isShort && (
        <IconButton
          label={isReading ? "Stop reading" : "Read aloud"}
          size="xs"
          className={cx(!isInRow && "max-md:hidden")}
          onClick={() => (isReading ? player.stop() : readAloud(message.id))}
        >
          {isReading ? <VolumeX /> : <Volume2 />}
        </IconButton>
      )}
      {!isShort && (
        <IconButton
          label="Edit"
          size="xs"
          className={cx(!isInRow && "max-md:hidden")}
          disabled={isBusy || isStreaming}
          onClick={onEdit}
        >
          <Pencil />
        </IconButton>
      )}
      <Menu items={items}>
        <IconButton label="More for this message" size="xs">
          <MoreHorizontal />
        </IconButton>
      </Menu>
    </div>
  );
}
