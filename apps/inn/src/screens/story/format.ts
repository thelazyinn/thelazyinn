import type { PromptPartKind } from "@thelazyinn/core";

const DAY = 86_400_000;

export type When = "today" | "yesterday" | "week" | "older";

export function whenKind(time: number, now: number): When {
  const start = new Date(now).setHours(0, 0, 0, 0);
  if (time >= start) return "today";
  if (time >= start - DAY) return "yesterday";
  if (time >= start - 6 * DAY) return "week";
  return "older";
}

/** "14:05", "Yesterday", "Tuesday" or "3 Mar" for a story's last activity. */
export function formatWhen(time: number, now = Date.now()): string {
  const date = new Date(time);
  switch (whenKind(time, now)) {
    case "today":
      return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    case "yesterday":
      return "Yesterday";
    case "week":
      return date.toLocaleDateString(undefined, { weekday: "long" });
    default:
      return date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        ...(new Date(now).getFullYear() === date.getFullYear() ? {} : { year: "numeric" }),
      });
  }
}

/** The first words of a message without the stars and marks that style them. */
export const plainPreview = (text: string): string =>
  text
    .replace(/[*`~]+|(?<!\w)_+|_+(?!\w)|^\s*[#>]+\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

/** Plain words for who added a part of what the AI was sent. */
export function describePart(part: { kind: PromptPartKind; source: string }): string {
  const [from, id = "", detail = ""] = part.source.split(":");
  if (part.source === "preset:instruction") return "A short instruction for this reply";
  switch (part.kind) {
    case "story":
      return "A message from the story";
    case "characters":
      return "Character details";
    case "persona":
      return "Your persona";
    case "notes":
      return "Pinned notes";
    case "lore":
      return "From a lorebook";
    case "memory":
      return "Remembered from earlier in the story";
    case "addons":
      return from === "addon"
        ? `Added by the addon ${id}${detail ? ` (${detail})` : ""}`
        : "An addon";
    default:
      return "Instructions from the preset";
  }
}

/** "1.2k" for sizes, so they stay short. */
export function shortCount(value: number): string {
  if (value < 1_000) return String(Math.round(value));
  if (value < 100_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${Math.round(value / 1_000)}k`;
}
