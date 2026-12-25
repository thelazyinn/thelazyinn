import type {
  DatabaseBridge,
  FileStore,
  SafetyCopy,
  SqlRow,
  SqlStatement,
  SqlValue,
} from "@thelazyinn/platform";
import { dropTriggers, unrecorded } from "knapsync";
import { newId } from "../ids.js";
import { withoutCues } from "../sounds/cues.js";
import {
  MIGRATION_V1_TO_V2,
  MIGRATION_V2_TO_V3,
  MIGRATION_V3_TO_V4,
  MIGRATION_V4_TO_V5,
  MIGRATION_V5_TO_V6,
  MIGRATION_V6_TO_V7,
  MIGRATION_V7_TO_V8,
  MIGRATION_V8_TO_V9,
  MIGRATION_V9_TO_V10,
  SCHEMA_V10,
} from "./schema.js";

export const SCHEMA_VERSION = 10;

/** Statements that take a database from the version in the key to the next one. */
export const MIGRATIONS: Readonly<Record<number, readonly string[]>> = {
  1: MIGRATION_V1_TO_V2,
  2: MIGRATION_V2_TO_V3,
  3: MIGRATION_V3_TO_V4,
  4: MIGRATION_V4_TO_V5,
  5: MIGRATION_V5_TO_V6,
  6: MIGRATION_V6_TO_V7,
  7: MIGRATION_V7_TO_V8,
  8: MIGRATION_V8_TO_V9,
  9: MIGRATION_V9_TO_V10,
};

const DAY = 24 * 60 * 60 * 1000;
export const SAFETY_COPY_DAYS = 7;

export type Clock = { now(): number };
export const systemClock: Clock = { now: () => Date.now() };

/** The engine's one way to the database. Reads go to `main`, every change is one batch. */
export class Store {
  /** Set while sync is on. The database then notes every write, and this hears of each. */
  syncing: { onWrite(): void } | undefined;

  constructor(
    readonly bridge: DatabaseBridge,
    readonly clock: Clock = systemClock,
  ) {}

  now(): number {
    return this.clock.now();
  }

  id(): string {
    return newId(this.clock.now());
  }

  all<T = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.bridge.query("main", sql, params) as Promise<T[]>;
  }

  async one<T = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    return (await this.all<T>(sql, params))[0];
  }

  async batch(statements: readonly SqlStatement[], options?: { erase?: boolean }): Promise<void> {
    await this.bridge.batch("main", statements, options);
    this.syncing?.onWrite();
  }

  /**
   * For writes the other devices make for themselves, such as a copy of a name kept in a story.
   * Never nest these, and never leave a change of the user's in them.
   */
  unrecorded(statements: readonly SqlStatement[]): SqlStatement[] {
    return this.syncing ? unrecorded(statements) : [...statements];
  }
}

export type OpenResult =
  | { status: "ready"; persistent: boolean; createdNew: boolean; migratedFrom?: number }
  | { status: "inUse" }
  | { status: "tooNew"; version: number }
  | { status: "failed"; reason: "unknownDatabase" | "error"; message: string };

async function userVersion(bridge: DatabaseBridge, db: "main" | "work"): Promise<number> {
  const row = (await bridge.query(db, "PRAGMA user_version"))[0];
  return Number(row?.user_version ?? 0);
}

/**
 * Opens the database, sets it up the first time and runs migrations on a work copy. The old
 * database becomes a safety copy only after the new one passes every check.
 */
export type SchemaPlan = {
  version: number;
  build: () => SqlStatement[];
  migrations: Readonly<Record<number, readonly string[]>>;
};

export const CURRENT_SCHEMA: SchemaPlan = {
  version: SCHEMA_VERSION,
  build: () => schemaStatements(),
  migrations: MIGRATIONS,
};

export async function openStore(
  bridge: DatabaseBridge,
  options: { takeOver?: boolean; schema?: SchemaPlan } = {},
): Promise<OpenResult> {
  const schema = options.schema ?? CURRENT_SCHEMA;
  let persistent: boolean;
  try {
    ({ persistent } = await bridge.open({ takeOver: options.takeOver }));
  } catch (error) {
    if ((error as { code?: string }).code === "DB_IN_USE") return { status: "inUse" };
    throw error;
  }
  const version = await userVersion(bridge, "main");
  if (version > schema.version) return { status: "tooNew", version };
  if (version === 0) {
    const tables = await bridge.query(
      "main",
      "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    if (Number(tables[0]?.n ?? 0) > 0) {
      return {
        status: "failed",
        reason: "unknownDatabase",
        message: "The database has tables but no version",
      };
    }
    await runOnWork(bridge, "empty", schema.build(), "setup");
    return { status: "ready", persistent, createdNew: true };
  }
  if (version < schema.version) {
    // A migration rewrites rows, which must not count as the user's changes. Sync puts the
    // triggers back when it starts.
    const stop = await dropTriggers({
      query: (sql, params) => bridge.query("main", sql, params),
      batch: (statements) => bridge.batch("main", statements),
    });
    await runOnWork(
      bridge,
      "main",
      [...stop, ...migrationStatements(schema, version)],
      "migration",
    );
    return { status: "ready", persistent, createdNew: false, migratedFrom: version };
  }
  return { status: "ready", persistent, createdNew: false };
}

export function schemaStatements(): SqlStatement[] {
  return [
    ...SCHEMA_V10.map((sql) => ({ sql })),
    { sql: `PRAGMA user_version = ${SCHEMA_VERSION}` },
  ];
}

export function migrationStatements(schema: SchemaPlan, from: number): SqlStatement[] {
  const statements: SqlStatement[] = [];
  for (let v = from; v < schema.version; v += 1) {
    const step = schema.migrations[v];
    if (!step) throw new Error(`No migration from version ${v}`);
    statements.push(...step.map((sql) => ({ sql })));
  }
  statements.push({ sql: `PRAGMA user_version = ${schema.version}` });
  return statements;
}

async function runOnWork(
  bridge: DatabaseBridge,
  from: "empty" | "main",
  statements: SqlStatement[],
  reason: "setup" | "migration",
): Promise<void> {
  await bridge.createWork(from);
  try {
    await bridge.batch("work", statements);
    await bridge.promoteWork(reason);
  } catch (error) {
    await bridge.discardWork();
    throw error;
  }
}

export type MessagePart =
  | { type: "text"; text: string; signature?: Signature }
  | { type: "image"; hash: string; mimeType: string; alt?: string }
  | { type: "thinking"; text: string; hidden?: boolean; signature?: Signature }
  | {
      type: "tool_call";
      id: string;
      tool: string;
      /** Disambiguated name sent to the AI when two addons share `tool`. */
      aiName?: string;
      addonId?: string;
      arguments: unknown;
      result?: {
        text: string;
        isError?: boolean;
        view?: unknown;
        data?: unknown;
        pictures?: { hash: string; alt?: string }[];
      };
      status: "starting" | "running" | "done" | "failed" | "pending";
      isHidden?: boolean;
      progress?: { text?: string; fraction?: number; data?: unknown };
      signature?: Signature;
    }
  /** Marks a message as written by an addon, with what the app draws for it. */
  | { type: "addon"; addonId: string; name: string; view?: unknown };

export type Signature = { value: string; protocol: string; baseUrl: string; modelId: string };

/** The words of a message, its text parts kept apart as paragraphs. */
export const proseOf = (parts: readonly MessagePart[]): string =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");

/** Only the text parts are searchable, as people see them. */
export function searchTextOf(parts: readonly MessagePart[]): string {
  return parts
    .filter((p): p is Extract<MessagePart, { type: "text" }> => p.type === "text")
    .map((p) => withoutCues(p.text))
    .join("\n");
}

/** Rows whose tool calls may still be at work, for `endOpenTools`. */
export const HAS_OPEN_TOOLS = `(partsJson LIKE '%"status":"running"%' OR partsJson LIKE '%"status":"starting"%')`;

/** Turns tool calls nobody will finish into failed ones. Undefined when there are none. */
export function endOpenTools(
  parts: readonly MessagePart[],
  text: string,
): MessagePart[] | undefined {
  const isOpen = (part: MessagePart) =>
    part.type === "tool_call" && (part.status === "running" || part.status === "starting");
  if (!parts.some(isOpen)) return undefined;
  return parts.map((part) =>
    part.type === "tool_call" && isOpen(part)
      ? { ...part, status: "failed", result: { ...(part.result ?? {}), text, isError: true } }
      : part,
  );
}

export type StartupReport = {
  stoppedReplies: number;
  removedSafetyCopies: number;
  removedFiles: number;
  safetyCopies: SafetyCopy[];
};

/** Startup work: cut-off replies become `stopped`, old safety copies go, unused files go. */
export async function startupCleanup(
  store: Store,
  files: FileStore,
  /** Files to keep although no row points at them yet. */
  keep: readonly string[] = [],
  ownFiles?: () => Promise<ReadonlySet<string>>,
): Promise<StartupReport> {
  const stoppedReplies = await stopCutOffReplies(store);
  const now = store.now();
  let removedSafetyCopies = 0;
  for (const copy of await store.bridge.listSafetyCopies()) {
    if (now - copy.createdAt > SAFETY_COPY_DAYS * DAY) {
      await store.bridge.deleteSafetyCopy(copy.id);
      removedSafetyCopies += 1;
    }
  }
  const safetyCopies = await store.bridge.listSafetyCopies();
  const removedFiles =
    safetyCopies.length === 0 ? await cleanUpFiles(store, files, keep, ownFiles) : 0;
  return { stoppedReplies, removedSafetyCopies, removedFiles, safetyCopies };
}

async function stopCutOffReplies(store: Store): Promise<number> {
  const rows = await store.all<{
    id: string;
    chatId: string;
    partsJson: string;
    modelId: string | null;
    connectionName: string | null;
  }>(
    `SELECT m.id, m.chatId, m.partsJson, m.modelId, c.name AS connectionName
     FROM messages m LEFT JOIN connections c ON c.id = m.connectionId
     WHERE m.status = 'streaming'`,
  );
  if (rows.length === 0) return 0;
  const now = store.now();
  const statements: SqlStatement[] = [];
  for (const row of rows) {
    const parts = JSON.parse(row.partsJson) as MessagePart[];
    statements.push({
      sql: "UPDATE messages SET status = 'stopped', searchText = ?, updatedAt = ? WHERE id = ?",
      params: [searchTextOf(parts), now, row.id],
    });
    statements.push({
      sql: `INSERT INTO usage_log (id, purpose, chatId, messageId, connectionName, modelId, outcome, costSource, createdAt)
            VALUES (?, 'reply', ?, ?, ?, ?, 'stopped', 'unknown', ?)`,
      params: [store.id(), row.chatId, row.id, row.connectionName ?? "", row.modelId ?? "", now],
    });
  }
  await store.batch(statements);
  return rows.length;
}

/** Files named anywhere inside a JSON column, such as a picture in a tool's result or a drawing. */
const namedIn = (table: string, column: string) => `
  UNION SELECT t.value FROM ${table}, json_tree(${table}.${column}) t
    WHERE t.type = 'text' AND length(t.value) = 64
      AND t.value IN (SELECT hash FROM files)`;

/** Every file hash some row still uses. Keep in step with the tables that hold hashes. */
export const USED_FILE_HASHES = `
  SELECT avatarHash AS hash FROM characters WHERE avatarHash IS NOT NULL
  UNION SELECT avatarHash FROM personas WHERE avatarHash IS NOT NULL
  UNION SELECT backgroundHash FROM themes WHERE backgroundHash IS NOT NULL
  UNION SELECT avatarHash FROM chat_participants WHERE avatarHash IS NOT NULL
  UNION SELECT hash FROM message_files
  UNION SELECT hash FROM pictures
  UNION SELECT j.value FROM drafts, json_each(drafts.fileHashesJson) j
  UNION SELECT packageHash FROM addons WHERE packageHash IS NOT NULL
  UNION SELECT pendingPackageHash FROM addons WHERE pendingPackageHash IS NOT NULL
  UNION SELECT j.value FROM sent_prompts, json_each(sent_prompts.promptJson, '$.fileHashes') j
  UNION SELECT j.value FROM message_originals, json_each(message_originals.fileHashesJson) j
  ${namedIn("messages", "partsJson")}
  ${namedIn("message_originals", "partsJson")}
  ${namedIn("node_state", "stateJson")}
  ${namedIn("addon_storage", "valueJson")}
  ${namedIn("addon_windows", "optionsJson")}
  UNION SELECT t.value FROM message_originals, json_each(message_originals.nodeStateJson) s,
      json_tree(json_extract(s.value, '$.stateJson')) t
    WHERE t.type = 'text' AND length(t.value) = 64
      AND t.value IN (SELECT hash FROM files)`;

/** Removes `files` rows nothing uses, then stored files without a row. Leaves new files alone. */
export async function cleanUpFiles(
  store: Store,
  files: FileStore,
  keep: readonly string[] = [],
  /** Files that belong to the app and to no story. Asked for only when there is something to remove. */
  ownFiles: () => Promise<ReadonlySet<string>> = async () => new Set(),
): Promise<number> {
  const cutoff = store.now() - DAY;
  const unused = await store.all<{ hash: string }>(
    `SELECT hash FROM files WHERE createdAt < ? AND hash NOT IN (${USED_FILE_HASHES})
     AND hash NOT IN (SELECT value FROM json_each(?))`,
    [cutoff, JSON.stringify(keep)],
  );
  if (unused.length > 0) {
    await store.batch(
      unused.flatMap((row) => [
        { sql: "DELETE FROM addon_files WHERE hash = ?", params: [row.hash] },
        { sql: "DELETE FROM files WHERE hash = ?", params: [row.hash] },
      ]),
    );
  }
  const known = new Set(
    (await store.all<{ hash: string }>("SELECT hash FROM files")).map((r) => r.hash),
  );
  const strays = (await files.list()).filter(
    ({ hash, modifiedAt }) => !known.has(hash) && modifiedAt < cutoff,
  );
  if (strays.length === 0) return 0;
  const own = await ownFiles().catch(() => undefined);
  // Better to keep a file too long than to remove what the app still needs.
  if (!own) return 0;
  let removed = 0;
  for (const stored of strays) {
    if (own.has(stored.hash)) continue;
    await files.delete(stored.hash);
    removed += 1;
  }
  return removed;
}
