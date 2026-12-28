import type { MessagePart, StoredMessage } from "@thelazyinn/core";

export type ReplyPiece = {
  messageId: string;
  part: number;
  kind: "text" | "thinking" | "tool";
  start: number;
  piece: string;
  replace?: boolean;
};

/**
 * applied: the message changed. stale: it already had this text. missing: no such message here
 * yet. gap: the piece doesn't continue what is there, so reload. finished: the message here isn't
 * being written, and its final text can differ from the pieces.
 */
export type PieceResult = "applied" | "stale" | "missing" | "gap" | "finished";

/** Puts an arriving piece into the messages and changes only the message it belongs to. */
export function applyReplyPiece(
  messages: StoredMessage[],
  piece: ReplyPiece,
): { messages: StoredMessage[]; result: PieceResult } {
  const index = messages.findIndex((message) => message.id === piece.messageId);
  const message = messages[index];
  if (!message) return { messages, result: "missing" };
  if (message.status !== "streaming") return { messages, result: "finished" };
  const part = nextPart(message.parts[piece.part], piece, message.parts.length);
  if (part === "stale" || part === "gap") return { messages, result: part };
  const parts = message.parts.slice();
  parts[piece.part] = part;
  const changed = messages.slice();
  changed[index] = { ...message, parts };
  return { messages: changed, result: "applied" };
}

function nextPart(
  old: MessagePart | undefined,
  piece: ReplyPiece,
  count: number,
): MessagePart | "stale" | "gap" {
  if (piece.kind === "tool") {
    if (piece.part > count) return "gap";
    try {
      const part = JSON.parse(piece.piece) as MessagePart;
      return part.type === "tool_call" ? part : "gap";
    } catch {
      return "gap";
    }
  }
  if (!old) {
    return piece.part === count && piece.start === 0
      ? { type: piece.kind, text: piece.piece }
      : "gap";
  }
  if (old.type !== piece.kind) return "gap";
  if (piece.replace && piece.start === 0) {
    return { ...old, text: piece.piece };
  }
  const have = old.text.length;
  if (piece.start > have) return "gap";
  if (piece.start + piece.piece.length <= have) return "stale";
  return { ...old, text: old.text + piece.piece.slice(have - piece.start) };
}

/** The same for "Write as me", where the text goes into the message box. */
export function applyDraftPiece(
  text: string,
  start: number,
  piece: string,
): { text: string; result: "applied" | "stale" | "gap" } {
  if (start > text.length) return { text, result: "gap" };
  if (start + piece.length <= text.length) return { text, result: "stale" };
  return { text: text + piece.slice(text.length - start), result: "applied" };
}
