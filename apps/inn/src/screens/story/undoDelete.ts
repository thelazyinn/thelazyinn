import type { EngineError } from "@thelazyinn/core";
import { ask, engine } from "../../lib/engine";
import type { useFeedback } from "../../ui/overlays";

type Message = { chatId: string; messageId: string };
/** `isBack` when Undo was pressed, and the story was too busy to put it back at once. */
type Deleted = Message & { isBack?: true };

type Waiting = {
  chatId: string;
  /** Settles once the message is deleted, or couldn't be. */
  begun: Promise<unknown>;
  /** The story went on before the notice was there. */
  isEnded?: true;
  close: () => void;
};

const KEY = "inn.deleted";
/** Those whose Undo is still on screen, with what takes it away. */
const waiting = new Map<string, Waiting>();

export const DELETE_FOR_GOOD = {
  title: "Delete this message?",
  text: "It's deleted for good. Any other versions of it stay.",
  yes: "Delete message",
  isDanger: true,
} as const;

/** What was stored, without anything that isn't a message. */
export function readDeleted(stored: string | null): Deleted[] {
  try {
    const list: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter(
      (one): one is Deleted =>
        typeof one?.chatId === "string" && typeof one?.messageId === "string",
    );
  } catch {
    return [];
  }
}

const read = () => readDeleted(localStorage.getItem(KEY));
const keep = (list: readonly Deleted[]) => localStorage.setItem(KEY, JSON.stringify(list));
const forget = (messageId: string) => keep(read().filter((one) => one.messageId !== messageId));

/** Deletes a message, and offers to put it back for as long as the notice is on screen. */
export async function deleteWithUndo(
  { chatId, messageId }: Message,
  {
    attempt,
    confirm,
    toast,
  }: Pick<ReturnType<typeof useFeedback>, "attempt" | "confirm" | "toast">,
): Promise<void> {
  try {
    // Written down first, so it is still deleted for good if the app closes in between.
    keep([...read(), { chatId, messageId }]);
  } catch {
    // Without that note Undo could leave the text behind, so it asks and deletes at once.
    if (!(await confirm(DELETE_FOR_GOOD))) return;
    await attempt(() => ask("messages.delete", { chatId, messageId }));
    return;
  }
  const begun = attempt(() => ask("messages.delete", { chatId, messageId, canUndo: true }));
  const one: Waiting = { chatId, begun, close: () => {} };
  waiting.set(messageId, one);
  if (!(await begun)) {
    waiting.delete(messageId);
    return forget(messageId);
  }
  if (one.isEnded) return;
  one.close = toast("Message deleted", {
    action: {
      label: "Undo",
      onPress: () => {
        waiting.delete(messageId);
        keep(
          read().map((one) =>
            one.messageId === messageId ? { ...one, isBack: true as const } : one,
          ),
        );
        void finishDeleting().then(() => {
          if (read().some((one) => one.messageId === messageId))
            toast("It comes back when the story isn't busy");
        });
      },
    },
    onGone: () => {
      if (waiting.delete(messageId)) void finishDeleting();
    },
  });
}

let last: Promise<void> = Promise.resolve();

/** Deletes for good what can't be undone any more, and puts back what was undone. */
function finishDeleting(): Promise<void> {
  last = last.then(async () => {
    for (const { messageId } of read()) {
      // Read again each time, because Undo can be pressed while another one is deleted.
      const one = read().find((next) => next.messageId === messageId);
      if (!one || waiting.has(messageId)) continue;
      const { chatId, isBack } = one;
      try {
        await ask(isBack ? "messages.restore" : "messages.delete", { chatId, messageId });
      } catch (error) {
        const { code } = error as EngineError;
        // Kept for the next time. While a reply is being written the story can't change at all.
        if (code !== "NOT_FOUND") {
          if (code !== "BUSY") console.error("Couldn't finish deleting a message", error);
          continue;
        }
      }
      forget(messageId);
    }
  });
  return last;
}

/** Takes Undo away before a story goes on or is copied, and deletes for good what it was for. */
export async function endUndo(chatId: string): Promise<void> {
  const ended = [...waiting].filter(([, one]) => one.chatId === chatId);
  if (ended.length === 0) return;
  for (const [, one] of ended) one.isEnded = true;
  await Promise.all(ended.map(([, { begun }]) => begun));
  for (const [messageId, one] of ended) {
    waiting.delete(messageId);
    one.close();
  }
  await finishDeleting();
}

/** Finishes what a closed app or a busy story left behind. */
export function watchDeleted(): () => void {
  void finishDeleting();
  return engine.on("turn", ({ stage, chatId }) => {
    if (stage === "ended") void finishDeleting();
    // A message sent since would leave the one put back on another branch, out of sight.
    else void endUndo(chatId);
  });
}
