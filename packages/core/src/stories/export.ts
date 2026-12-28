import type { Store } from "../db/store.js";
import { withoutCues } from "../sounds/cues.js";
import { readBranch, type StoredMessage } from "./tree.js";

export type StoryExportFormat = "markdown" | "sillytavern";

type Speaker = { id: string; name: string; kind: "human" | "ai" };

function textOf(message: { parts: StoredMessage["parts"] }): string {
  return message.parts
    .flatMap((p) => (p.type === "text" ? [withoutCues(p.text)] : []))
    .join("\n")
    .trim();
}

export function safeFileName(name: string, fallback = "story"): string {
  return (
    name
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .replace(/^\.+/, "") || fallback
  );
}

async function loadAll(store: Store, chatId: string) {
  const chat = await store.one<{ title: string; createdAt: number }>(
    "SELECT title, createdAt FROM chats WHERE id = ?",
    [chatId],
  );
  if (!chat) throw new Error("The story doesn't exist");
  const speakers = await store.all<Speaker>(
    "SELECT id, name, kind FROM chat_participants WHERE chatId = ? ORDER BY turnOrder",
    [chatId],
  );
  const messages: StoredMessage[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await readBranch(store, chatId, { before, limit: 500 });
    messages.unshift(...page.messages);
    if (!page.hasOlder || page.messages.length === 0) break;
    before = page.messages[0]?.id;
  }
  return { chat, speakers, messages };
}

function speakerName(message: StoredMessage, speakers: Speaker[]): string {
  const found = speakers.find((s) => s.id === message.participantId);
  if (found) return found.name;
  if (message.role === "user") return speakers.find((s) => s.kind === "human")?.name ?? "You";
  if (message.role === "system") return "Narrator";
  return speakers.find((s) => s.kind === "ai")?.name ?? "Character";
}

/** The open branch as a story to read or keep. Thinking and hidden data are left out. */
export async function exportStory(
  store: Store,
  chatId: string,
  format: StoryExportFormat,
): Promise<{ name: string; text: string; mimeType: string }> {
  const { chat, speakers, messages } = await loadAll(store, chatId);
  const base = safeFileName(chat.title);
  if (format === "markdown") {
    const lines = [`# ${chat.title}`, ""];
    for (const message of messages) {
      lines.push(`**${speakerName(message, speakers)}**`, "", textOf(message) || "*(empty)*", "");
    }
    return {
      name: `${base}.md`,
      text: `${lines.join("\n").trimEnd()}\n`,
      mimeType: "text/markdown",
    };
  }
  const human = speakers.find((s) => s.kind === "human")?.name ?? "You";
  const character = speakers.find((s) => s.kind === "ai")?.name ?? "Character";
  const created = new Date(chat.createdAt).toISOString();
  const lines = [
    JSON.stringify({
      user_name: human,
      character_name: character,
      create_date: created,
      chat_metadata: { title: chat.title },
    }),
  ];
  const swipeTexts = new Map<string, string>();
  const ids = messages.flatMap((m) => m.versionIds);
  if (ids.length > 0) {
    const rows = await store.all<{ id: string; partsJson: string }>(
      `SELECT id, partsJson FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    for (const row of rows) swipeTexts.set(row.id, textOf({ parts: JSON.parse(row.partsJson) }));
  }
  for (const message of messages) {
    const isUser = message.role === "user";
    const swipes = isUser
      ? [textOf(message)]
      : message.versionIds.map((id) => swipeTexts.get(id) ?? "");
    lines.push(
      JSON.stringify({
        name: speakerName(message, speakers),
        is_user: isUser,
        is_system: message.role === "system",
        send_date: new Date(message.createdAt).toISOString(),
        mes: textOf(message),
        swipe_id: isUser ? 0 : Math.max(0, message.versionIndex),
        swipes,
        extra: {},
      }),
    );
  }
  return { name: `${base}.jsonl`, text: `${lines.join("\n")}\n`, mimeType: "application/jsonl" };
}
