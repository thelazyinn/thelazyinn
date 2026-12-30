import type { SqlStatement } from "@thelazyinn/platform";
import { type MessagePart, type Store, searchTextOf } from "../db/store.js";

export type MessageRole = "user" | "assistant" | "system";
export type MessageStatus = "streaming" | "complete" | "stopped" | "failed";

/** The shape of a story's tree, without message text. */
type TreeRow = {
  id: string;
  parentMessageId: string | null;
  lastChildId: string | null;
  isDeleted: number;
  createdAt: number;
  contextStartId: string | null;
};

export class StoryError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "BUSY" | "INVALID",
    message: string,
  ) {
    super(message);
    this.name = "StoryError";
  }
}

/** The order of swipes, the same on every device. */
const olderFirst = (a: TreeRow, b: TreeRow) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);

/** A time after every sibling's, so a new version is the last one even if a clock is behind. */
const after = (tree: StoryTree, parentId: string | null, now: number) =>
  Math.max(now, ...(tree.children.get(parentId) ?? []).map((row) => row.createdAt + 1));

/** The tree of one story, loaded once for a change or a read. */
export class StoryTree {
  readonly byId = new Map<string, TreeRow>();
  readonly children = new Map<string | null, TreeRow[]>();

  constructor(
    readonly chatId: string,
    rows: TreeRow[],
    readonly currentLeafId: string | null,
    readonly lastRootId: string | null,
  ) {
    for (const row of rows) {
      this.byId.set(row.id, row);
      const list = this.children.get(row.parentMessageId) ?? [];
      list.push(row);
      this.children.set(row.parentMessageId, list);
    }
    for (const list of this.children.values()) list.sort(olderFirst);
  }

  static async load(store: Store, chatId: string): Promise<StoryTree> {
    const chat = await store.one<{ currentLeafId: string | null; lastRootId: string | null }>(
      "SELECT currentLeafId, lastRootId FROM chats WHERE id = ?",
      [chatId],
    );
    if (!chat) throw new StoryError("NOT_FOUND", "The story doesn't exist");
    const rows = await store.all<TreeRow>(
      `SELECT id, parentMessageId, lastChildId, isDeleted, createdAt, contextStartId
       FROM messages WHERE chatId = ?`,
      [chatId],
    );
    return new StoryTree(chatId, rows, chat.currentLeafId, chat.lastRootId);
  }

  get(id: string): TreeRow {
    const row = this.byId.get(id);
    if (!row) throw new StoryError("NOT_FOUND", "The message doesn't exist in this story");
    return row;
  }

  /** Every row from the root down to `id`, deleted ones included. */
  pathTo(id: string | null): TreeRow[] {
    const path: TreeRow[] = [];
    const seen = new Set<string>();
    let at = id;
    while (at) {
      if (seen.has(at)) throw new StoryError("INVALID", "This story's messages form a loop");
      seen.add(at);
      const row = this.get(at);
      path.push(row);
      at = row.parentMessageId;
    }
    return path.reverse();
  }

  /** The open branch as the reader sees it: no deleted messages. */
  branch(): TreeRow[] {
    return this.pathTo(this.currentLeafId).filter((row) => !row.isDeleted);
  }

  siblings(id: string): TreeRow[] {
    return this.children.get(this.get(id).parentMessageId) ?? [];
  }

  /**
   * The versions a visible message offers: its siblings, plus the remaining siblings of any
   * deleted messages just above it, so their branches stay reachable.
   */
  versions(id: string): TreeRow[] {
    const out: TreeRow[] = [];
    const seen = new Set<string>();
    const add = (rows: TreeRow[]) => {
      for (const row of rows) {
        if (row.isDeleted || seen.has(row.id)) continue;
        seen.add(row.id);
        out.push(row);
      }
    };
    add(this.siblings(id));
    let parent = this.get(id).parentMessageId;
    for (let steps = 0; parent && steps <= this.byId.size; steps += 1) {
      const row = this.get(parent);
      if (!row.isDeleted) break;
      add(this.siblings(row.id));
      parent = row.parentMessageId;
    }
    return out;
  }

  /** From `id`, follow `lastChildId` down to the end, then step back to a message that isn't deleted. */
  descend(id: string): string | null {
    let at: TreeRow = this.get(id);
    const seen = new Set<string>();
    while (!seen.has(at.id)) {
      seen.add(at.id);
      const kids = this.children.get(at.id) ?? [];
      if (kids.length === 0) break;
      const next = kids.find((k) => k.id === at.lastChildId) ?? kids[kids.length - 1];
      if (!next) break;
      at = next;
    }
    return this.visibleAtOrAbove(at.id);
  }

  visibleAtOrAbove(id: string | null): string | null {
    let at = id;
    for (let steps = 0; at && steps <= this.byId.size; steps += 1) {
      const row = this.get(at);
      if (!row.isDeleted) return row.id;
      at = row.parentMessageId;
    }
    return null;
  }

  /** Where the AI starts reading for this leaf: the stored start, or the next visible after it. */
  contextStart(leafId: string | null): string | null {
    if (!leafId) return null;
    const startId = this.get(leafId).contextStartId;
    if (!startId) return null;
    const path = this.pathTo(leafId);
    const index = path.findIndex((row) => row.id === startId);
    if (index < 0) return null;
    return path.slice(index).find((row) => !row.isDeleted)?.id ?? null;
  }
}

/** Statements that make `leafId` the open leaf and remember the path to it. */
export function openPathStatements(
  tree: StoryTree,
  leafId: string | null,
  now: number,
): SqlStatement[] {
  const statements: SqlStatement[] = [];
  const path = tree.pathTo(leafId);
  const root = path[0];
  statements.push({
    sql: "UPDATE chats SET currentLeafId = ?, lastRootId = COALESCE(?, lastRootId), updatedAt = ? WHERE id = ?",
    params: [leafId, root?.id ?? null, now, tree.chatId],
  });
  for (let i = 0; i + 1 < path.length; i += 1) {
    const parent = path[i] as TreeRow;
    const child = path[i + 1] as TreeRow;
    if (parent.lastChildId !== child.id) {
      statements.push({
        sql: "UPDATE messages SET lastChildId = ? WHERE id = ?",
        params: [child.id, parent.id],
      });
    }
  }
  return statements;
}

export type NewMessage = {
  role: MessageRole;
  participantId: string | null;
  parts: MessagePart[];
  status?: MessageStatus;
  connectionId?: string | null;
  modelId?: string | null;
  presetId?: string | null;
  presetHash?: string | null;
  fileHashes?: string[];
};

function insertMessage(
  chatId: string,
  id: string,
  parentId: string | null,
  contextStartId: string | null,
  message: NewMessage,
  now: number,
): SqlStatement[] {
  const status = message.status ?? "complete";
  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO messages (id, chatId, parentMessageId, participantId, role, status, partsJson,
              searchText, contextStartId, connectionId, modelId, presetId, presetHash, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        chatId,
        parentId,
        message.participantId,
        message.role,
        status,
        JSON.stringify(message.parts),
        status === "streaming" ? "" : searchTextOf(message.parts),
        contextStartId,
        message.connectionId ?? null,
        message.modelId ?? null,
        message.presetId ?? null,
        message.presetHash ?? null,
        now,
        now,
      ],
    },
  ];
  for (const hash of new Set(message.fileHashes ?? imageHashes(message.parts))) {
    statements.push({
      sql: "INSERT INTO message_files (messageId, hash) VALUES (?, ?)",
      params: [id, hash],
    });
  }
  return statements;
}

export function imageHashes(parts: readonly MessagePart[]): string[] {
  return parts.flatMap((p) => (p.type === "image" ? [p.hash] : []));
}

/** Adds a message under `parentId` (the open leaf by default) and opens it. */
export async function addMessage(
  store: Store,
  chatId: string,
  message: NewMessage,
  options: { id?: string; parentId?: string | null; extra?: SqlStatement[] } = {},
): Promise<string> {
  const tree = await StoryTree.load(store, chatId);
  const parentId = options.parentId === undefined ? tree.currentLeafId : options.parentId;
  if (parentId) tree.get(parentId);
  const id = options.id ?? store.id();
  const now = store.now();
  const createdAt = after(tree, parentId, now);
  const contextStartId = parentId ? tree.get(parentId).contextStartId : null;
  const added = new StoryTree(
    chatId,
    [
      ...tree.byId.values(),
      {
        id,
        parentMessageId: parentId,
        lastChildId: null,
        isDeleted: 0,
        createdAt,
        contextStartId,
      },
    ],
    tree.currentLeafId,
    tree.lastRootId,
  );
  await store.batch([
    ...insertMessage(chatId, id, parentId, contextStartId, message, createdAt),
    ...openPathStatements(added, id, now),
    { sql: "UPDATE chats SET lastActivityAt = ? WHERE id = ?", params: [now, chatId] },
    ...(options.extra ?? []),
  ]);
  return id;
}

/**
 * Adds another version of `messageId` (a swipe or an edited resend) and opens it. The new version
 * keeps where the AI starts reading, or points at itself when the old one did.
 */
export async function addVersion(
  store: Store,
  messageId: string,
  chatId: string,
  message: NewMessage,
  options: { id?: string; extra?: SqlStatement[] } = {},
): Promise<string> {
  const tree = await StoryTree.load(store, chatId);
  const replaced = tree.get(messageId);
  const id = options.id ?? store.id();
  const now = store.now();
  const createdAt = after(tree, replaced.parentMessageId, now);
  const contextStartId = replaced.contextStartId === replaced.id ? id : replaced.contextStartId;
  const added = new StoryTree(
    chatId,
    [
      ...tree.byId.values(),
      {
        id,
        parentMessageId: replaced.parentMessageId,
        lastChildId: null,
        isDeleted: 0,
        createdAt,
        contextStartId,
      },
    ],
    tree.currentLeafId,
    tree.lastRootId,
  );
  await store.batch([
    ...insertMessage(chatId, id, replaced.parentMessageId, contextStartId, message, createdAt),
    ...openPathStatements(added, id, now),
    { sql: "UPDATE chats SET lastActivityAt = ? WHERE id = ?", params: [now, chatId] },
    ...(options.extra ?? []),
  ]);
  return id;
}

/** Opens `messageId`'s branch: follows the remembered path below it to the end. */
export async function selectMessage(
  store: Store,
  chatId: string,
  messageId: string,
): Promise<string | null> {
  const tree = await StoryTree.load(store, chatId);
  tree.get(messageId);
  const leaf = tree.descend(messageId);
  await store.batch(openPathStatements(tree, leaf, store.now()));
  return leaf;
}

export type UndoResult = {
  leafId: string | null;
  draftText: string;
  draftFiles: string[];
  undoneIds: string[];
} | null;

/**
 * Undo: the leaf moves to the parent of the user's last message on the branch, and that message's
 * text and pictures return to the message box. The undone messages stay in the tree.
 */
export async function undo(store: Store, chatId: string): Promise<UndoResult> {
  const tree = await StoryTree.load(store, chatId);
  const branch = tree.branch();
  const ids = branch.map((r) => r.id);
  if (ids.length === 0) return null;
  const placeholders = ids.map(() => "?").join(",");
  const users = await store.all<{ id: string; partsJson: string }>(
    `SELECT id, partsJson FROM messages WHERE id IN (${placeholders}) AND role = 'user'`,
    ids,
  );
  const userIds = new Set(users.map((u) => u.id));
  const last = [...branch].reverse().find((row) => userIds.has(row.id));
  if (!last) return null;
  const parts = JSON.parse(users.find((u) => u.id === last.id)?.partsJson ?? "[]") as MessagePart[];
  const leafId = tree.visibleAtOrAbove(last.parentMessageId);
  const now = store.now();
  const draft = await store.one<{ text: string; fileHashesJson: string }>(
    "SELECT text, fileHashesJson FROM drafts WHERE chatId = ?",
    [chatId],
  );
  const returned = searchTextOf(parts);
  const draftText = draft?.text ? `${returned}\n\n${draft.text}` : returned;
  const draftFiles = [
    ...new Set([...imageHashes(parts), ...(JSON.parse(draft?.fileHashesJson ?? "[]") as string[])]),
  ];
  const statements: SqlStatement[] = [
    ...openPathStatements(tree, leafId, now),
    {
      sql: `INSERT INTO drafts (chatId, text, fileHashesJson, updatedAt) VALUES (?, ?, ?, ?)
            ON CONFLICT (chatId) DO UPDATE SET text = excluded.text, fileHashesJson = excluded.fileHashesJson, updatedAt = excluded.updatedAt`,
      params: [chatId, draftText, JSON.stringify(draftFiles), now],
    },
  ];
  if (leafId) {
    statements.push({
      sql: "UPDATE messages SET lastChildId = NULL WHERE id = ?",
      params: [leafId],
    });
  } else {
    statements.push({ sql: "UPDATE chats SET lastRootId = NULL WHERE id = ?", params: [chatId] });
  }
  const lastIndex = branch.findIndex((row) => row.id === last.id);
  const undoneIds = lastIndex >= 0 ? branch.slice(lastIndex).map((row) => row.id) : [last.id];
  await store.batch(statements);
  return { leafId, draftText, draftFiles, undoneIds };
}

function withoutSignatures(parts: readonly MessagePart[]): MessagePart[] {
  return parts.map((part) => {
    if (!("signature" in part) || part.signature === undefined) return part;
    const { signature: _dropped, ...rest } = part;
    return rest as MessagePart;
  });
}

export function originalInsertStatement(
  chatId: string,
  messageId: string,
  originalParts: readonly MessagePart[],
  now: number,
  options: {
    wasDeleted?: boolean;
    nodeStateJson?: string;
    sentPromptJson?: string | null;
  } = {},
): SqlStatement {
  return {
    sql: `INSERT OR IGNORE INTO message_originals
            (messageId, chatId, partsJson, nodeStateJson, sentPromptJson, fileHashesJson, wasDeleted, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      messageId,
      chatId,
      JSON.stringify(originalParts),
      options.nodeStateJson ?? "[]",
      options.sentPromptJson ?? null,
      JSON.stringify([...new Set(imageHashes(originalParts))]),
      options.wasDeleted ? 1 : 0,
      now,
    ],
  };
}

/** "Save": changes the message in place. Provider signatures are dropped, since the text changed. */
export async function editMessage(
  store: Store,
  messageId: string,
  parts: MessagePart[],
  options: { chatId?: string; keepOriginal?: boolean } = {},
): Promise<void> {
  const row = await store.one<{
    chatId: string;
    partsJson: string;
    status: MessageStatus;
    isDeleted: number;
  }>("SELECT chatId, partsJson, status, isDeleted FROM messages WHERE id = ?", [messageId]);
  if (!row || row.isDeleted) throw new StoryError("NOT_FOUND", "The message doesn't exist");
  if (row.status === "streaming") throw new StoryError("BUSY", "The reply is still arriving");
  const clean = withoutSignatures(parts);
  const now = store.now();
  const statements: SqlStatement[] = [];
  if (options.keepOriginal) {
    const prevParts = JSON.parse(row.partsJson) as MessagePart[];
    statements.push(
      originalInsertStatement(options.chatId ?? row.chatId, messageId, prevParts, now),
    );
  } else {
    statements.push({
      sql: "DELETE FROM message_originals WHERE messageId = ?",
      params: [messageId],
    });
  }
  statements.push(
    {
      sql: "UPDATE messages SET partsJson = ?, searchText = ?, updatedAt = ? WHERE id = ?",
      params: [JSON.stringify(clean), searchTextOf(clean), now, messageId],
    },
    { sql: "DELETE FROM message_files WHERE messageId = ?", params: [messageId] },
    ...[...new Set(imageHashes(clean))].map((hash) => ({
      sql: "INSERT INTO message_files (messageId, hash) VALUES (?, ?)",
      params: [messageId, hash],
    })),
  );
  await store.batch(statements, { erase: !options.keepOriginal });
}

function scrubPromptJson(
  promptJson: string,
  messageId: string,
  isRemembered: boolean,
): string | null {
  try {
    const parsed = JSON.parse(promptJson) as {
      parts?: { id?: string; source?: string; text?: string }[];
      removedParts?: { id?: string; source?: string; text?: string }[];
      [k: string]: unknown;
    };
    const historySource = `history:${messageId}`;
    const stays = (part: { id?: string; source?: string }) =>
      part.source !== historySource &&
      part.id !== historySource &&
      !(isRemembered && part.source?.startsWith("addon:memory:"));
    let changed = false;
    if (Array.isArray(parsed.parts)) {
      const next = parsed.parts.filter(stays);
      if (next.length !== parsed.parts.length) {
        parsed.parts = next;
        changed = true;
      }
    }
    if (Array.isArray(parsed.removedParts)) {
      const next = parsed.removedParts.filter(stays);
      if (next.length !== parsed.removedParts.length) {
        parsed.removedParts = next;
        changed = true;
      }
    }
    return changed ? JSON.stringify(parsed) : null;
  } catch {
    return null;
  }
}

/**
 * Deletes one message for good. The row stays, empty, because later messages link through it.
 * If it was the leaf, another version opens, or the leaf moves up.
 */
export async function deleteMessage(
  store: Store,
  chatId: string,
  messageId: string,
  options: { keepOriginal?: boolean } = {},
): Promise<string | null> {
  const tree = await StoryTree.load(store, chatId);
  const row = tree.get(messageId);
  if (row.isDeleted) {
    // Deleted with the original kept: this time it goes as well.
    const kept =
      !options.keepOriginal &&
      (await store.one("SELECT 1 FROM message_originals WHERE messageId = ?", [messageId]));
    if (!kept) return tree.currentLeafId;
  }
  const msgRow = await store.one<{ partsJson: string; status: MessageStatus }>(
    "SELECT partsJson, status FROM messages WHERE id = ?",
    [messageId],
  );
  if (msgRow?.status === "streaming") {
    throw new StoryError("BUSY", "Stop the reply before deleting it");
  }
  const now = store.now();
  const statements: SqlStatement[] = [];
  if (options.keepOriginal) {
    const existingOrig = await store.one<{ messageId: string }>(
      "SELECT messageId FROM message_originals WHERE messageId = ?",
      [messageId],
    );
    const nodeStates = await store.all<{
      id: string;
      addonId: string;
      stateJson: string | null;
      dataVersion: number;
      updatedAt: number;
    }>(
      "SELECT id, addonId, stateJson, dataVersion, updatedAt FROM node_state WHERE messageId = ?",
      [messageId],
    );
    const sentPrompt = await store.one<{ promptJson: string; createdAt: number }>(
      "SELECT promptJson, createdAt FROM sent_prompts WHERE messageId = ?",
      [messageId],
    );
    const nodeStateJson = JSON.stringify(nodeStates);
    const sentPromptJson = sentPrompt ? JSON.stringify(sentPrompt) : null;
    if (existingOrig) {
      statements.push({
        sql: "UPDATE message_originals SET wasDeleted = 1, nodeStateJson = ?, sentPromptJson = ? WHERE messageId = ?",
        params: [nodeStateJson, sentPromptJson, messageId],
      });
    } else {
      const prevParts = JSON.parse(msgRow?.partsJson ?? "[]") as MessagePart[];
      statements.push(
        originalInsertStatement(chatId, messageId, prevParts, now, {
          wasDeleted: true,
          nodeStateJson,
          sentPromptJson,
        }),
      );
    }
  } else {
    statements.push({
      sql: "DELETE FROM message_originals WHERE messageId = ?",
      params: [messageId],
    });
    const chapters = (
      await store.all<{ id: string; firstMessageId: string; lastMessageId: string }>(
        "SELECT id, firstMessageId, lastMessageId FROM story_chapters WHERE chatId = ?",
        [chatId],
      )
    ).filter((one) => {
      if (!tree.byId.has(one.lastMessageId)) return false;
      const ids = tree.pathTo(one.lastMessageId).map((step) => step.id);
      const first = ids.indexOf(one.firstMessageId);
      return first !== -1 && ids.indexOf(messageId) >= first;
    });
    const isRemembered = chapters.length > 0;
    statements.push(
      // Memory keeps nothing of it either: these chapters are written again without it.
      {
        sql: "DELETE FROM story_facts WHERE messageId = ? AND isEdited = 0",
        params: [messageId],
      },
      {
        sql: `UPDATE story_facts SET passage = '', findJson = '[]', updatedAt = ?
              WHERE messageId = ?`,
        params: [now, messageId],
      },
      ...chapters.map(({ id }) => ({
        sql: `UPDATE story_chapters SET line = '', recap = '', scenesJson = '[]', sourceHash = '',
                updatedAt = ? WHERE id = ?`,
        params: [now, id],
      })),
    );
    const sentRow = await store.one<{ messageId: string; promptJson: string }>(
      "SELECT messageId, promptJson FROM sent_prompts WHERE chatId = ?",
      [chatId],
    );
    if (sentRow && sentRow.messageId !== messageId) {
      const scrubbed = scrubPromptJson(sentRow.promptJson, messageId, isRemembered);
      if (scrubbed !== null) {
        statements.push({
          sql: "UPDATE sent_prompts SET promptJson = ? WHERE chatId = ?",
          params: [scrubbed, chatId],
        });
      }
    }
    const origRows = await store.all<{ messageId: string; sentPromptJson: string | null }>(
      "SELECT messageId, sentPromptJson FROM message_originals WHERE chatId = ? AND messageId <> ? AND sentPromptJson IS NOT NULL",
      [chatId, messageId],
    );
    for (const orig of origRows) {
      if (!orig.sentPromptJson) continue;
      try {
        const parsedOrig = JSON.parse(orig.sentPromptJson) as {
          promptJson: string;
          createdAt: number;
        };
        const scrubbed = scrubPromptJson(parsedOrig.promptJson, messageId, isRemembered);
        if (scrubbed !== null) {
          statements.push({
            sql: "UPDATE message_originals SET sentPromptJson = ? WHERE messageId = ?",
            params: [JSON.stringify({ ...parsedOrig, promptJson: scrubbed }), orig.messageId],
          });
        }
      } catch {
        // Ignore unparseable legacy prompt JSON.
      }
    }
  }
  if (!options.keepOriginal) {
    statements.push({ sql: "DELETE FROM pictures WHERE messageId = ?", params: [messageId] });
  }
  statements.push(
    { sql: "DELETE FROM node_state WHERE messageId = ?", params: [messageId] },
    { sql: "DELETE FROM message_files WHERE messageId = ?", params: [messageId] },
    { sql: "DELETE FROM sent_prompts WHERE messageId = ?", params: [messageId] },
    {
      sql: `UPDATE messages SET isDeleted = 1, partsJson = '[]', searchText = '', errorJson = NULL, updatedAt = ?
            WHERE id = ?`,
      params: [now, messageId],
    },
  );
  row.isDeleted = 1;
  let leafId = tree.currentLeafId;
  if (tree.currentLeafId === messageId) {
    const sibling = tree.siblings(messageId).find((s) => !s.isDeleted);
    leafId = sibling ? tree.descend(sibling.id) : tree.visibleAtOrAbove(row.parentMessageId);
  }
  if (leafId !== tree.currentLeafId) statements.push(...openPathStatements(tree, leafId, now));
  await store.batch(statements, { erase: !options.keepOriginal });
  return leafId;
}

/** Puts back the first original kept when an addon edited or deleted a message. */
export async function restoreOriginal(
  store: Store,
  chatId: string,
  messageId: string,
): Promise<{ wasDeleted: boolean }> {
  const orig = await store.one<{
    partsJson: string;
    nodeStateJson: string;
    sentPromptJson: string | null;
    wasDeleted: number;
    createdAt: number;
  }>(
    "SELECT partsJson, nodeStateJson, sentPromptJson, wasDeleted, createdAt FROM message_originals WHERE messageId = ? AND chatId = ?",
    [messageId, chatId],
  );
  if (!orig) throw new StoryError("NOT_FOUND", "There is no original to put back");
  const tree = await StoryTree.load(store, chatId);
  const treeRow = tree.get(messageId);
  const msgRow = await store.one<{ status: MessageStatus; isDeleted: number }>(
    "SELECT status, isDeleted FROM messages WHERE id = ? AND chatId = ?",
    [messageId, chatId],
  );
  if (!msgRow) throw new StoryError("NOT_FOUND", "The message doesn't exist");
  if (msgRow.status === "streaming") throw new StoryError("BUSY", "Stop the reply first");

  const parts = JSON.parse(orig.partsJson) as MessagePart[];
  const now = store.now();
  const statements: SqlStatement[] = [
    {
      sql: "UPDATE messages SET isDeleted = 0, partsJson = ?, searchText = ?, updatedAt = ? WHERE id = ?",
      params: [orig.partsJson, searchTextOf(parts), now, messageId],
    },
    { sql: "DELETE FROM message_files WHERE messageId = ?", params: [messageId] },
    ...[...new Set(imageHashes(parts))].map((hash) => ({
      sql: "INSERT INTO message_files (messageId, hash) VALUES (?, ?)",
      params: [messageId, hash],
    })),
    { sql: "DELETE FROM message_originals WHERE messageId = ?", params: [messageId] },
  ];

  const wasDeleted = orig.wasDeleted === 1;
  if (wasDeleted) {
    const installedIds = new Set(
      (await store.all<{ id: string }>("SELECT id FROM addons")).map((r) => r.id),
    );
    const savedStates = JSON.parse(orig.nodeStateJson) as {
      id: string;
      addonId: string;
      stateJson: string | null;
      dataVersion: number;
      updatedAt: number;
    }[];
    for (const s of savedStates) {
      if (!installedIds.has(s.addonId)) continue;
      statements.push({
        sql: `INSERT INTO node_state (id, chatId, messageId, addonId, stateJson, dataVersion, updatedAt)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (messageId, addonId) WHERE messageId IS NOT NULL
              DO UPDATE SET stateJson = excluded.stateJson, dataVersion = excluded.dataVersion, updatedAt = excluded.updatedAt`,
        params: [s.id, chatId, messageId, s.addonId, s.stateJson, s.dataVersion, s.updatedAt],
      });
    }
    if (orig.sentPromptJson) {
      try {
        const sp = JSON.parse(orig.sentPromptJson) as { promptJson: string; createdAt: number };
        statements.push({
          sql: `INSERT INTO sent_prompts (chatId, messageId, promptJson, createdAt) VALUES (?, ?, ?, ?)
                ON CONFLICT (chatId) DO NOTHING`,
          params: [chatId, messageId, sp.promptJson, sp.createdAt],
        });
      } catch {
        // Ignore unparseable saved prompt.
      }
    }
    treeRow.isDeleted = 0;
    const writtenSince = await store.one(
      "SELECT 1 FROM messages WHERE chatId = ? AND createdAt > ? AND isDeleted = 0 LIMIT 1",
      [chatId, orig.createdAt],
    );
    if (!writtenSince) {
      const leaf = tree.descend(messageId);
      statements.push(...openPathStatements(tree, leaf, now));
    }
  }

  await store.batch(statements, { erase: true });
  return { wasDeleted };
}

/** Moves where the AI starts reading. Only the leaf changes, so older branches keep their line. */
export async function setContextStart(
  store: Store,
  chatId: string,
  startId: string | null,
  extra: readonly SqlStatement[] = [],
): Promise<void> {
  const tree = await StoryTree.load(store, chatId);
  if (!tree.currentLeafId) throw new StoryError("INVALID", "The story has no messages yet");
  if (startId && !tree.pathTo(tree.currentLeafId).some((r) => r.id === startId)) {
    throw new StoryError("INVALID", "The start must be on the open branch");
  }
  await store.batch([
    {
      sql: "UPDATE messages SET contextStartId = ? WHERE id = ?",
      params: [startId, tree.currentLeafId],
    },
    ...extra,
  ]);
}

export type StoredMessage = {
  id: string;
  parentMessageId: string | null;
  participantId: string | null;
  role: MessageRole;
  status: MessageStatus;
  parts: MessagePart[];
  error: unknown;
  connectionId: string | null;
  modelId: string | null;
  createdAt: number;
  updatedAt: number;
  versionIndex: number;
  versionCount: number;
  versionIds: string[];
  hasOriginal?: boolean;
};

type MessageRow = {
  id: string;
  parentMessageId: string | null;
  participantId: string | null;
  role: MessageRole;
  status: MessageStatus;
  partsJson: string;
  errorJson: string | null;
  connectionId: string | null;
  modelId: string | null;
  createdAt: number;
  updatedAt: number;
};

/** The open branch, newest last. `before` and `limit` page backwards from the leaf. */
export async function readBranch(
  store: Store,
  chatId: string,
  options: { before?: string; limit?: number } = {},
): Promise<{ messages: StoredMessage[]; hasOlder: boolean; contextStartId: string | null }> {
  const tree = await StoryTree.load(store, chatId);
  let branch = tree.branch();
  if (options.before) {
    const index = branch.findIndex((r) => r.id === options.before);
    branch = index < 0 ? [] : branch.slice(0, index);
  }
  const limit = options.limit ?? 50;
  const page = branch.slice(Math.max(0, branch.length - limit));
  const ids = page.map((r) => r.id);
  const rows =
    ids.length === 0
      ? []
      : await store.all<MessageRow>(
          `SELECT id, parentMessageId, participantId, role, status, partsJson, errorJson, connectionId,
                  modelId, createdAt, updatedAt
           FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`,
          ids,
        );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const originals =
    ids.length === 0
      ? new Set<string>()
      : new Set(
          (
            await store.all<{ messageId: string }>(
              `SELECT messageId FROM message_originals WHERE messageId IN (${ids.map(() => "?").join(",")})`,
              ids,
            )
          ).map((r) => r.messageId),
        );
  const messages = page.map((treeRow) => {
    const row = byId.get(treeRow.id) as MessageRow;
    const versions = tree.versions(treeRow.id);
    return {
      id: row.id,
      parentMessageId: row.parentMessageId,
      participantId: row.participantId,
      role: row.role,
      status: row.status,
      parts: JSON.parse(row.partsJson) as MessagePart[],
      error: row.errorJson ? JSON.parse(row.errorJson) : null,
      connectionId: row.connectionId,
      modelId: row.modelId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      versionIndex: versions.findIndex((v) => v.id === row.id),
      versionCount: versions.length,
      versionIds: versions.map((v) => v.id),
      hasOriginal: originals.has(row.id),
    };
  });
  return {
    messages,
    hasOlder: page.length < branch.length,
    contextStartId: tree.contextStart(tree.currentLeafId),
  };
}

/** An addon's state at a message (the newest one unless given): the snapshot nearest above it. */
export async function readNodeState(
  store: Store,
  chatId: string,
  addonId: string,
  atId?: string | null,
): Promise<{ state: unknown; dataVersion: number } | undefined> {
  const tree = await StoryTree.load(store, chatId);
  const rows = await store.all<{
    messageId: string | null;
    stateJson: string | null;
    dataVersion: number;
  }>("SELECT messageId, stateJson, dataVersion FROM node_state WHERE chatId = ? AND addonId = ?", [
    chatId,
    addonId,
  ]);
  const byMessage = new Map(rows.map((r) => [r.messageId, r]));
  const branch = atId === undefined ? tree.branch() : tree.pathTo(atId);
  for (let i = branch.length - 1; i >= 0; i -= 1) {
    const found = byMessage.get((branch[i] as TreeRow).id);
    if (found)
      return found.stateJson === null
        ? undefined
        : { state: JSON.parse(found.stateJson), dataVersion: found.dataVersion };
  }
  const start = byMessage.get(null);
  if (!start || start.stateJson === null) return undefined;
  return { state: JSON.parse(start.stateJson), dataVersion: start.dataVersion };
}

/** Saves an addon's snapshot at a message (or before the first one). `null` records a clear. */
export function nodeStateStatement(
  store: Store,
  chatId: string,
  messageId: string | null,
  addonId: string,
  state: unknown,
  dataVersion = 1,
): SqlStatement {
  const json = state === null || state === undefined ? null : JSON.stringify(state);
  const now = store.now();
  if (messageId === null) {
    return {
      sql: `INSERT INTO node_state (id, chatId, messageId, addonId, stateJson, dataVersion, updatedAt)
            VALUES (?, ?, NULL, ?, ?, ?, ?)
            ON CONFLICT (chatId, addonId) WHERE messageId IS NULL
            DO UPDATE SET stateJson = excluded.stateJson, dataVersion = excluded.dataVersion, updatedAt = excluded.updatedAt`,
      params: [store.id(), chatId, addonId, json, dataVersion, now],
    };
  }
  return {
    sql: `INSERT INTO node_state (id, chatId, messageId, addonId, stateJson, dataVersion, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (messageId, addonId) WHERE messageId IS NOT NULL
          DO UPDATE SET stateJson = excluded.stateJson, dataVersion = excluded.dataVersion, updatedAt = excluded.updatedAt`,
    params: [store.id(), chatId, messageId, addonId, json, dataVersion, now],
  };
}
