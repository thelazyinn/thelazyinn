import type { StoredMessage } from "@thelazyinn/core";
import {
  Copy,
  Flag,
  MoreHorizontal,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
  UserRound,
} from "lucide-react";
import { cx, IconButton } from "../../ui/controls";
import { Menu, type MenuItem } from "../../ui/overlays";
import { useAddonItems } from "./AddonBits";
import { type StoryActions, textOf } from "./actions";

export type Other = { id: string; name: string };

/**
 * Clean inline footer action bar (never overlaps prose on mobile or desktop).
 * Quietly tucked beneath each bubble/turn; revealed on hover/focus on desktop and softly visible on touch.
 */
export function MessageActions({
  message,
  actions,
  isBusy,
  isLatest,
  isStart,
  others,
  onEdit,
  className,
}: {
  message: StoredMessage;
  actions: StoryActions;
  isBusy: boolean;
  isLatest: boolean;
  isStart: boolean;
  others: Other[];
  onEdit: () => void;
  className?: string;
}) {
  const isReply = message.role === "assistant";
  const isStreaming = message.status === "streaming";
  const hasText = textOf(message).length > 0;
  const addonItems = useAddonItems("message.menu", actions.chatId, message.id);
  const items: MenuItem[] = [
    hasText && { label: "Copy", icon: <Copy />, onSelect: () => actions.copy(message) },
    { label: "Edit", icon: <Pencil />, isDisabled: isBusy || isStreaming, onSelect: onEdit },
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
    ...addonItems,
    "line",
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
  return (
    <div
      className={cx(
        "inline-flex items-center gap-0.5 opacity-75 transition-opacity duration-150 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:has-[[data-popup-open]]:opacity-100",
        className,
      )}
    >
      {hasText && (
        <IconButton
          label="Copy"
          size="xs"
          className="max-md:hidden"
          onClick={() => actions.copy(message)}
        >
          <Copy />
        </IconButton>
      )}
      <IconButton
        label="Edit"
        size="xs"
        className="max-md:hidden"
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
