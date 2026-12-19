/** The words for something that was changed on two devices. */
import type { Conflict, ConflictSide } from "@thelazyinn/core";

export const otherName = (conflict: Conflict): string =>
  conflict.devices.filter(Boolean).join(" and ") || "your other device";

/** `replyLength` to `Reply length`. */
const spaced = (id: string) => {
  const words = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
};

export function conflictTitle({ kind, id, title }: Conflict): string {
  if (kind === "setting") return `Setting: ${spaced(id.replace(/Id$/, ""))}`;
  if (kind === "prompt") return `Hidden instructions: ${spaced(id)}`;
  if (kind === "model") return `Model: ${title}`;
  return title || "Untitled";
}

function whenText(time: number, now = new Date()): string {
  const date = new Date(time);
  const clock = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return `today at ${clock}`;
  return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })} at ${clock}`;
}

const isValue = ({ kind }: Conflict) =>
  kind === "setting" || kind === "model" || kind === "prompt" || kind === "addonValue";

/** One side in a line or two. */
export function sideText(conflict: Conflict, side: ConflictSide): string {
  const when = side.at ? ` ${whenText(side.at)}` : "";
  if (side.isDeleted) return `Deleted${when}`;
  if (conflict.kind === "story") {
    const count = side.messages ?? 0;
    if (count === 0) return `The story's details changed${when}`;
    const messages = count === 1 ? "1 new or changed message" : `${count} new or changed messages`;
    const last = side.text ? ` “${side.text}”` : "";
    return `${messages}${side.at ? `, last one${when}` : ""}.${last}`;
  }
  if (isValue(conflict) && side.text !== undefined) return side.text;
  return `Edited${when}`;
}

/** What is lost by keeping the other side. */
export function removed(side: ConflictSide, whose: string): string | undefined {
  const count = side.messages ?? 0;
  if (count === 0) return undefined;
  return count === 1
    ? `${whose} 1 message will be removed`
    : `${whose} ${count} messages will be removed`;
}
