import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import { openPathStatements, StoryTree } from "./tree.js";

export type NewParticipant = {
  kind: "human" | "ai";
  role: "player" | "npc" | "gm";
  name: string;
  characterId?: string | null;
  personaId?: string | null;
  avatarHash?: string | null;
};

export type NewChat = {
  title?: string;
  folderId?: string | null;
  presetId?: string | null;
  participants: NewParticipant[];
  /** Greetings of the first character, names already filled in. Each becomes a root to swipe. */
  greetings?: string[];
};

/** Starts a story with its cast. Every greeting is a sibling root; the first one opens. */
export async function createChat(store: Store, input: NewChat): Promise<string> {
  const now = store.now();
  const chatId = store.id();
  const statements: SqlStatement[] = [];
  const participantIds = input.participants.map(() => store.id());
  const human = input.participants.findIndex((p) => p.kind === "human");
  statements.push({
    sql: `INSERT INTO chats (id, title, folderId, presetId, lastActivityAt, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    params: [
      chatId,
      input.title ?? "New story",
      input.folderId ?? null,
      input.presetId ?? null,
      now,
      now,
      now,
    ],
  });
  input.participants.forEach((p, index) => {
    statements.push({
      sql: `INSERT INTO chat_participants (id, chatId, kind, role, characterId, personaId, name, avatarHash,
              turnOrder, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        participantIds[index] as string,
        chatId,
        p.kind,
        p.role,
        p.characterId ?? null,
        p.personaId ?? null,
        p.name,
        p.avatarHash ?? null,
        index,
        now,
        now,
      ],
    });
  });
  if (human >= 0) {
    statements.push({
      sql: "UPDATE chats SET activeParticipantId = ? WHERE id = ?",
      params: [participantIds[human] as string, chatId],
    });
  }
  const speaker = input.participants.findIndex((p) => p.kind === "ai" && p.characterId);
  const greetingIds: string[] = [];
  for (const [index, text] of (input.greetings ?? []).entries()) {
    const id = store.id();
    greetingIds.push(id);
    statements.push({
      sql: `INSERT INTO messages (id, chatId, parentMessageId, participantId, role, status, partsJson, searchText,
              createdAt, updatedAt)
            VALUES (?, ?, NULL, ?, 'assistant', 'complete', ?, ?, ?, ?)`,
      params: [
        id,
        chatId,
        speaker >= 0 ? (participantIds[speaker] as string) : null,
        JSON.stringify([{ type: "text", text }]),
        text,
        // Apart from each other, as their time is their order.
        now + index,
        now,
      ],
    });
  }
  const first = greetingIds[0];
  if (first) {
    statements.push(
      ...openPathStatements(
        new StoryTree(
          chatId,
          greetingIds.map((id, index) => ({
            id,
            parentMessageId: null,
            lastChildId: null,
            isDeleted: 0,
            createdAt: now + index,
            contextStartId: null,
          })),
          null,
          null,
        ),
        first,
        now,
      ),
    );
  }
  await store.batch(statements);
  return chatId;
}

/** Deletes a story and everything in it for good. Stop its reply first. */
export function deleteChatStatements(chatId: string): SqlStatement[] {
  return [
    "DELETE FROM message_originals WHERE chatId = ?",
    "DELETE FROM chat_addons WHERE chatId = ?",
    "DELETE FROM addon_windows WHERE chatId = ?",
    "DELETE FROM node_state WHERE chatId = ?",
    "DELETE FROM pictures WHERE chatId = ?",
    "DELETE FROM message_files WHERE messageId IN (SELECT id FROM messages WHERE chatId = ?)",
    "UPDATE chats SET currentLeafId = NULL, lastRootId = NULL WHERE id = ?",
    "DELETE FROM messages WHERE chatId = ?",
    "DELETE FROM chat_notes WHERE chatId = ?",
    "DELETE FROM story_facts WHERE chatId = ?",
    "DELETE FROM story_chapters WHERE chatId = ?",
    "DELETE FROM voices WHERE ownerKind = 'story' AND ownerId = ?",
    "DELETE FROM device_settings WHERE key = 'words:' || ?",
    "DELETE FROM drafts WHERE chatId = ?",
    "DELETE FROM sent_prompts WHERE chatId = ?",
    "DELETE FROM lorebook_links WHERE chatId = ?",
    "DELETE FROM chat_participants WHERE chatId = ?",
    "DELETE FROM chats WHERE id = ?",
  ].map((sql) => ({ sql, params: [chatId] }));
}

export async function deleteChat(store: Store, chatId: string): Promise<void> {
  const statements = deleteChatStatements(chatId);
  // Only the story itself is noted as deleted. Its thousands of rows needn't be.
  const story = statements.pop() as SqlStatement;
  await store.batch([...store.unrecorded(statements), story], { erase: true });
}
