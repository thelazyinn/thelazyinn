import type { FileStore, SqlStatement } from "@thelazyinn/platform";
import {
  exportCardJson,
  exportCardPng,
  type ImportedCard,
  type LorebookData,
  parseCard,
} from "../cards/card.js";
import { isPng } from "../cards/png.js";
import type { Store } from "../db/store.js";
import { safeFileName } from "../stories/export.js";

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
  );
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class LibraryError extends Error {
  constructor(
    readonly code: "ALREADY_IMPORTED" | "NOT_FOUND" | "INVALID_FILE",
    message: string,
    readonly details: Record<string, string> = {},
  ) {
    super(message);
    this.name = "LibraryError";
  }
}

/** Saves a file and returns the statement that records it. Write the file before the rows. */
export async function storeFile(
  store: Store,
  files: FileStore,
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ hash: string; statement: SqlStatement }> {
  const hash = await files.put(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
  return {
    hash,
    statement: {
      sql: `INSERT INTO files (hash, mimeType, byteSize, createdAt) VALUES (?, ?, ?, ?)
            ON CONFLICT (hash) DO UPDATE SET createdAt = excluded.createdAt`,
      params: [hash, mimeType, bytes.length, store.now()],
    },
  };
}

export function lorebookStatements(
  store: Store,
  lorebookId: string,
  book: LorebookData,
  now: number,
): SqlStatement[] {
  return [
    {
      sql: `INSERT INTO lorebooks (id, name, description, scanDepth, tokenBudget, recursiveScanning, extrasJson,
              createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        lorebookId,
        book.name,
        book.description,
        book.scanDepth,
        book.tokenBudget,
        book.recursiveScanning ? 1 : 0,
        JSON.stringify(book.extras),
        now,
        now,
      ],
    },
    ...book.entries.map((entry) => ({
      sql: `INSERT INTO lorebook_entries (id, lorebookId, name, content, keysJson, isEnabled, rulesJson, priority,
              sortOrder, extrasJson, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        store.id(),
        lorebookId,
        entry.name,
        entry.content,
        JSON.stringify(entry.keys),
        entry.isEnabled ? 1 : 0,
        JSON.stringify(entry.rules),
        entry.priority,
        entry.sortOrder,
        JSON.stringify(entry.extras),
        now,
        now,
      ],
    })),
  ];
}

export type ImportChoice = "ask" | "keepBoth" | "replace";

/**
 * Imports a character card. Its built-in lorebook becomes a normal lorebook linked to the
 * character. Importing the same file again asks first, then keeps both or replaces.
 */
export async function importCharacter(
  store: Store,
  files: FileStore,
  bytes: Uint8Array,
  choice: ImportChoice = "ask",
): Promise<{ characterId: string; card: ImportedCard }> {
  let card: ImportedCard;
  try {
    card = parseCard(bytes);
  } catch (error) {
    throw new LibraryError("INVALID_FILE", (error as Error).message);
  }
  const importHash = await sha256Hex(bytes);
  const existing = await store.one<{ id: string; name: string }>(
    "SELECT id, name FROM characters WHERE importHash = ? ORDER BY createdAt LIMIT 1",
    [importHash],
  );
  if (existing && choice === "ask") {
    throw new LibraryError("ALREADY_IMPORTED", "This card is already in the library", {
      characterId: existing.id,
      name: existing.name,
    });
  }
  const now = store.now();
  const statements: SqlStatement[] = [];
  let avatarHash: string | null = null;
  if (card.png) {
    const saved = await storeFile(store, files, card.png, "image/png");
    avatarHash = saved.hash;
    statements.push(saved.statement);
  }
  const replacing = existing && choice === "replace" ? existing.id : null;
  const characterId = replacing ?? store.id();
  const nickname =
    typeof (card.card.data as Record<string, unknown>).nickname === "string"
      ? ((card.card.data as Record<string, unknown>).nickname as string)
      : null;
  if (replacing) {
    const linked = await store.all<{ lorebookId: string }>(
      "SELECT lorebookId FROM lorebook_links WHERE characterId = ? AND isFromCard = 1",
      [replacing],
    );
    for (const { lorebookId } of linked) {
      statements.push(
        { sql: "DELETE FROM lorebook_links WHERE lorebookId = ?", params: [lorebookId] },
        { sql: "DELETE FROM lorebook_entries WHERE lorebookId = ?", params: [lorebookId] },
        { sql: "DELETE FROM lorebooks WHERE id = ?", params: [lorebookId] },
      );
    }
    statements.push(
      {
        sql: `UPDATE characters SET name = ?, nickname = ?, cardJson = ?, tagsJson = ?, avatarHash = ?, updatedAt = ?
              WHERE id = ?`,
        params: [
          card.name,
          nickname,
          JSON.stringify(card.card),
          JSON.stringify(card.tags),
          avatarHash,
          now,
          replacing,
        ],
      },
      ...store.unrecorded([
        {
          sql: "UPDATE chat_participants SET name = ?, avatarHash = ?, updatedAt = ? WHERE characterId = ?",
          params: [card.name, avatarHash, now, replacing],
        },
      ]),
    );
  } else {
    statements.push({
      sql: `INSERT INTO characters (id, name, nickname, cardJson, tagsJson, avatarHash, importHash, originJson,
              createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        characterId,
        card.name,
        nickname,
        JSON.stringify(card.card),
        JSON.stringify(card.tags),
        avatarHash,
        importHash,
        JSON.stringify({ kind: "file", sha256: importHash }),
        now,
        now,
      ],
    });
  }
  if (card.lorebook) {
    const lorebookId = store.id();
    statements.push(...lorebookStatements(store, lorebookId, card.lorebook, now), {
      sql: `INSERT INTO lorebook_links (id, lorebookId, characterId, isFromCard, createdAt) VALUES (?, ?, ?, 1, ?)`,
      params: [store.id(), lorebookId, characterId, now],
    });
  }
  await store.batch(statements);
  return { characterId, card };
}

export async function readLorebook(store: Store, lorebookId: string): Promise<LorebookData> {
  const book = await store.one<{
    name: string;
    description: string;
    scanDepth: number | null;
    tokenBudget: number | null;
    recursiveScanning: number;
    extrasJson: string;
  }>(
    "SELECT name, description, scanDepth, tokenBudget, recursiveScanning, extrasJson FROM lorebooks WHERE id = ?",
    [lorebookId],
  );
  if (!book) throw new LibraryError("NOT_FOUND", "The lorebook doesn't exist");
  const entries = await store.all<{
    name: string;
    content: string;
    keysJson: string;
    isEnabled: number;
    rulesJson: string;
    priority: number;
    sortOrder: number;
    extrasJson: string;
  }>(
    `SELECT name, content, keysJson, isEnabled, rulesJson, priority, sortOrder, extrasJson
     FROM lorebook_entries WHERE lorebookId = ? ORDER BY sortOrder, createdAt`,
    [lorebookId],
  );
  return {
    name: book.name,
    description: book.description,
    scanDepth: book.scanDepth,
    tokenBudget: book.tokenBudget,
    recursiveScanning: book.recursiveScanning === 1,
    extras: JSON.parse(book.extrasJson),
    entries: entries.map((e) => ({
      name: e.name,
      content: e.content,
      keys: JSON.parse(e.keysJson),
      isEnabled: e.isEnabled === 1,
      rules: JSON.parse(e.rulesJson),
      priority: e.priority,
      sortOrder: e.sortOrder,
      extras: JSON.parse(e.extrasJson),
    })),
  };
}

/** Exports a character as a PNG card (when it has a picture) or JSON, with its card lorebook. */
export async function exportCharacter(
  store: Store,
  files: FileStore,
  characterId: string,
  format: "png" | "json",
): Promise<{ name: string; bytes: Uint8Array; mimeType: string }> {
  const row = await store.one<{ name: string; cardJson: string; avatarHash: string | null }>(
    "SELECT name, cardJson, avatarHash FROM characters WHERE id = ?",
    [characterId],
  );
  if (!row) throw new LibraryError("NOT_FOUND", "The character doesn't exist");
  const card = JSON.parse(row.cardJson) as Record<string, unknown>;
  const data = { ...(card.data as Record<string, unknown>), name: row.name };
  const link = await store.one<{ lorebookId: string }>(
    "SELECT lorebookId FROM lorebook_links WHERE characterId = ? AND isFromCard = 1 LIMIT 1",
    [characterId],
  );
  const lorebook = link ? await readLorebook(store, link.lorebookId) : null;
  const full = { ...card, data };
  if (format === "png") {
    const picture = row.avatarHash ? await files.get(row.avatarHash) : undefined;
    const pictureBytes = picture ? new Uint8Array(await picture.arrayBuffer()) : undefined;
    if (!pictureBytes || !isPng(pictureBytes)) {
      throw new LibraryError("INVALID_FILE", "A PNG card needs a PNG picture");
    }
    const bytes = exportCardPng(full, lorebook, pictureBytes);
    return { name: `${safeFileName(row.name, "character")}.png`, bytes, mimeType: "image/png" };
  }
  return {
    name: `${safeFileName(row.name, "character")}.json`,
    bytes: new TextEncoder().encode(exportCardJson(full, lorebook)),
    mimeType: "application/json",
  };
}
