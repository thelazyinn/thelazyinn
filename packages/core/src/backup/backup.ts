import type {
  DatabaseBridge,
  FileStore,
  SqlRow,
  SqlStatement,
  SqlValue,
} from "@thelazyinn/platform";
import { strFromU8, strToU8, type Unzipped, unzipSync, type Zippable, zipSync } from "fflate";
import { dropTriggers } from "knapsync";
import { BUNDLED_ADDON_IDS, RETIRED_ADDON_IDS } from "../addons/bundled.js";
import {
  SCHEMA_V1,
  SCHEMA_V2,
  SCHEMA_V3,
  SCHEMA_V4,
  SCHEMA_V5,
  SCHEMA_V6,
  SCHEMA_V7,
  SCHEMA_V8,
  SCHEMA_V9,
  SCHEMA_V10,
} from "../db/schema.js";
import {
  type Clock,
  CURRENT_SCHEMA,
  type MessagePart,
  migrationStatements,
  SCHEMA_VERSION,
  type SchemaPlan,
  searchTextOf,
  USED_FILE_HASHES,
} from "../db/store.js";
import { sha256Hex } from "../library/characters.js";
import { syncDatabase } from "../sync/sync.js";

export const BACKUP_FORMAT = "lazyinn-backup/1";

/** Tables that stay on the device: emptied in a backup, kept or emptied on restore. */
export const DEVICE_ONLY_TABLES = [
  "device_settings",
  "model_catalog",
  "drafts",
  "sent_prompts",
  "addon_windows",
  "synced_secrets",
] as const;

/** The full schema of each version a backup can come from. */
const SCHEMAS: Readonly<Record<number, readonly string[]>> = {
  1: SCHEMA_V1,
  2: SCHEMA_V2,
  3: SCHEMA_V3,
  4: SCHEMA_V4,
  5: SCHEMA_V5,
  6: SCHEMA_V6,
  7: SCHEMA_V7,
  8: SCHEMA_V8,
  9: SCHEMA_V9,
  10: SCHEMA_V10,
};

export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  createdAt: number;
  counts: Record<string, number>;
  files: { hash: string; bytes: number }[];
};

export class BackupError extends Error {
  constructor(
    readonly code: "INVALID_FILE" | "TOO_NEW" | "DAMAGED_BACKUP",
    message: string,
  ) {
    super(message);
    this.name = "BackupError";
  }
}

async function tableNames(bridge: DatabaseBridge, db: "main" | "work"): Promise<string[]> {
  const rows = await bridge.query(
    db,
    `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
     AND name <> 'message_search' AND name NOT LIKE 'message_search_%'
     AND name NOT LIKE 'knapsync!_%' ESCAPE '!' ORDER BY name`,
  );
  return rows.map((r) => String(r.name));
}

const MAX_BACKUP_BYTES = 2 * 1024 ** 3;
const MAX_TABLE_BYTES = 512 * 1024 ** 2;
const MAX_FILE_BYTES = 256 * 1024 ** 2;

const isPlainRow = (row: unknown): row is SqlRow =>
  typeof row === "object" &&
  row !== null &&
  !Array.isArray(row) &&
  Object.values(row).every((v) => v === null || typeof v === "string" || typeof v === "number");

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

export type BackupResult = { name: string; bytes: Uint8Array; manifest: BackupManifest };

/**
 * Makes a backup from one consistent moment, even while a reply arrives. Keys, addon secrets
 * and device-only tables are left out.
 */
export async function createBackup(
  bridge: DatabaseBridge,
  files: FileStore,
  options: { appVersion: string; clock: Clock },
): Promise<BackupResult> {
  await bridge.createWork("main");
  const zip: Zippable = {};
  const counts: Record<string, number> = {};
  const fileList: { hash: string; bytes: number }[] = [];
  try {
    const streaming = await bridge.query(
      "work",
      "SELECT id, partsJson FROM messages WHERE status = 'streaming'",
    );
    const statements: SqlStatement[] = streaming.map((row) => ({
      sql: "UPDATE messages SET status = 'stopped', searchText = ? WHERE id = ?",
      params: [searchTextOf(JSON.parse(String(row.partsJson)) as MessagePart[]), row.id as string],
    }));
    // What is deleted from this copy must not count as deleted on this device.
    statements.unshift(...(await dropTriggers(syncDatabase(bridge, "work"))));
    statements.push(...DEVICE_ONLY_TABLES.map((t) => ({ sql: `DELETE FROM ${t}` })));
    statements.push({ sql: "DELETE FROM addon_storage WHERE scope = 'local'" });
    // The backup carries only files that something uses.
    statements.push({ sql: `DELETE FROM addon_files WHERE hash NOT IN (${USED_FILE_HASHES})` });
    statements.push({ sql: `DELETE FROM files WHERE hash NOT IN (${USED_FILE_HASHES})` });
    await bridge.batch("work", statements);
    const broken = await bridge.query("work", "PRAGMA foreign_key_check");
    if (broken.length > 0)
      throw new BackupError("DAMAGED_BACKUP", "Some links in the database are broken");

    for (const table of await tableNames(bridge, "work")) {
      const rows = await bridge.query("work", `SELECT * FROM ${quote(table)}`);
      counts[table] = rows.length;
      zip[`tables/${table}.json`] = [strToU8(JSON.stringify(rows)), { level: 6 }];
    }
    const used = await bridge.query("work", "SELECT hash FROM files");
    for (const row of used) {
      const hash = String(row.hash);
      const blob = await files.get(hash);
      if (!blob) throw new BackupError("DAMAGED_BACKUP", `A stored file is missing: ${hash}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      zip[`files/${hash}`] = [bytes, { level: 0 }];
      fileList.push({ hash, bytes: bytes.length });
    }
  } finally {
    await bridge.discardWork();
  }
  const createdAt = options.clock.now();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    appVersion: options.appVersion,
    createdAt,
    counts,
    files: fileList,
  };
  zip["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  const stamp = new Date(createdAt).toISOString().slice(0, 10);
  return { name: `lazy-inn-backup-${stamp}.zip`, bytes: zipSync(zip), manifest };
}

export type OpenedBackup = { manifest: BackupManifest; entries: Unzipped };

/** Reads a backup and checks it all before anything changes. */
export async function readBackup(
  bytes: Uint8Array,
  schema: SchemaPlan = CURRENT_SCHEMA,
): Promise<OpenedBackup> {
  let entries: Unzipped;
  let refused: string | undefined;
  let total = 0;
  try {
    entries = unzipSync(bytes, {
      filter(file) {
        const known =
          file.name === "manifest.json" ||
          /^tables\/[a-z_]+\.json$/.test(file.name) ||
          /^files\/[0-9a-f]{64}$/.test(file.name);
        if (!known) return false;
        const limit = file.name.startsWith("files/") ? MAX_FILE_BYTES : MAX_TABLE_BYTES;
        total += file.originalSize;
        if (file.originalSize > limit || total > MAX_BACKUP_BYTES) {
          refused ??= `${file.name} is too large`;
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new BackupError("INVALID_FILE", "The file isn't a backup");
  }
  if (refused) throw new BackupError("DAMAGED_BACKUP", `The backup can't be opened: ${refused}`);
  const raw = entries["manifest.json"];
  if (!raw) throw new BackupError("INVALID_FILE", "The file isn't a backup");
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(raw)) as BackupManifest;
  } catch {
    throw new BackupError("DAMAGED_BACKUP", "The backup's contents list can't be read");
  }
  if (manifest?.format !== BACKUP_FORMAT)
    throw new BackupError("INVALID_FILE", "The file isn't a backup");
  if (
    !Number.isInteger(manifest.schemaVersion) ||
    !Array.isArray(manifest.files) ||
    !manifest.files.every((f) => typeof f?.hash === "string" && /^[0-9a-f]{64}$/.test(f.hash))
  ) {
    throw new BackupError("DAMAGED_BACKUP", "The backup's contents list is damaged");
  }
  if (manifest.schemaVersion > schema.version) {
    throw new BackupError("TOO_NEW", "The backup comes from a newer version of the app");
  }
  if (!SCHEMAS[manifest.schemaVersion]) {
    throw new BackupError("DAMAGED_BACKUP", "The backup's database version is unknown");
  }
  for (const file of manifest.files) {
    const data = entries[`files/${file.hash}`];
    if (!data || (await sha256Hex(data)) !== file.hash) {
      throw new BackupError("DAMAGED_BACKUP", "A file in the backup is missing or damaged");
    }
  }
  return { manifest, entries };
}

export type RestoreOptions = { schema?: SchemaPlan };

/**
 * Replaces everything with the backup. A new database is built on the side and swapped in only
 * when everything worked; the old one becomes a safety copy. Stop every reply first.
 * Gives the addons whose code differs from what was here: they may not have this device's secrets.
 */
export async function restoreBackup(
  bridge: DatabaseBridge,
  files: FileStore,
  backup: OpenedBackup,
  options: RestoreOptions = {},
): Promise<{ strangeAddons: string[] }> {
  const schema = options.schema ?? CURRENT_SCHEMA;
  const { manifest, entries } = backup;
  for (const file of manifest.files) {
    const data = entries[`files/${file.hash}`] as Uint8Array;
    await files.put(new Blob([data as Uint8Array<ArrayBuffer>]));
  }
  const deviceSettings = await bridge.query("main", "SELECT * FROM device_settings");
  const localStorage = await bridge.query(
    "main",
    "SELECT * FROM addon_storage WHERE scope = 'local'",
  );
  const here = new Map(
    (await bridge.query("main", "SELECT id, packageHash FROM addons")).map((row) => [
      row.id,
      row.packageHash,
    ]),
  );
  /** Addons from the backup whose code isn't exactly what this device already had. */
  let strangers = new Set<unknown>();
  await bridge.createWork("empty");
  try {
    const base = SCHEMAS[manifest.schemaVersion] as readonly string[];
    await bridge.batch("work", [
      ...base.map((sql) => ({ sql })),
      { sql: `PRAGMA user_version = ${manifest.schemaVersion}` },
    ]);
    const tables = new Set(await tableNames(bridge, "work"));
    const statements: SqlStatement[] = [];
    for (const name of Object.keys(entries)) {
      const match = /^tables\/([a-z_]+)\.json$/.exec(name);
      if (!match) continue;
      const table = match[1] as string;
      // Sync's own tables are never restored: sync is off until the user joins again.
      if (table.startsWith("knapsync_")) continue;
      if (!tables.has(table))
        throw new BackupError("DAMAGED_BACKUP", `The backup has an unknown table: ${table}`);
      if ((DEVICE_ONLY_TABLES as readonly string[]).includes(table)) continue;
      const columns = new Set(
        (await bridge.query("work", `PRAGMA table_info(${quote(table)})`)).map((c) =>
          String(c.name),
        ),
      );
      let rows: unknown;
      try {
        rows = JSON.parse(strFromU8(entries[name] as Uint8Array));
      } catch {
        throw new BackupError("DAMAGED_BACKUP", `The backup's ${table} can't be read`);
      }
      if (!Array.isArray(rows) || !rows.every(isPlainRow)) {
        throw new BackupError("DAMAGED_BACKUP", `The backup's ${table} is damaged`);
      }
      if (table === "addons") {
        strangers = new Set(
          rows.filter((row) => here.get(row.id) !== row.packageHash).map((row) => row.id),
        );
      }
      for (const row of rows) {
        // Addon storage kept only on a device stays with that device.
        if (table === "addon_storage" && row.scope === "local") continue;
        const keys = Object.keys(row);
        for (const key of keys) {
          if (!columns.has(key))
            throw new BackupError(
              "DAMAGED_BACKUP",
              `The backup has an unknown column: ${table}.${key}`,
            );
        }
        statements.push({
          sql: `INSERT INTO ${quote(table)} (${keys.map(quote).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
          params: keys.map((k) => row[k] as SqlValue),
        });
      }
    }
    const carry = (table: string, row: SqlRow): SqlStatement => {
      const keys = Object.keys(row);
      return {
        sql: `INSERT INTO ${table} (${keys.map(quote).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
        params: keys.map((k) => row[k] as SqlValue),
      };
    };
    statements.push(...deviceSettings.map((row) => carry("device_settings", row)));
    statements.push(
      ...localStorage
        .filter((row) => !strangers.has(row.addonId))
        .map((row) => carry("addon_storage", row)),
    );
    // Addons from a backup never run by themselves: only the app's own count as bundled, and
    // every other one waits for the user to approve it again on this device.
    // The next start still reads the choices made in the retired ones, and then removes them.
    const own = [...BUNDLED_ADDON_IDS, ...RETIRED_ADDON_IDS];
    const bundled = own.map(() => "?").join(", ");
    if (manifest.schemaVersion >= 2) {
      statements.push({
        sql: `DELETE FROM addon_requires WHERE addonId IN (SELECT id FROM addons WHERE id NOT IN (${bundled}) AND packageHash IS NULL)`,
        params: own,
      });
    }
    statements.push(
      {
        sql: `DELETE FROM addons WHERE id NOT IN (${bundled}) AND packageHash IS NULL`,
        params: own,
      },
      {
        sql: `UPDATE addons SET isBundled = 0, isEnabled = 0, approvedJson = '{}', originJson = '{"kind":"backup"}' WHERE id NOT IN (${bundled})`,
        params: own,
      },
      {
        sql: `UPDATE addons SET isBundled = 1, packageHash = NULL, pendingPackageHash = NULL, approvedJson = '{}' WHERE id IN (${bundled})`,
        params: own,
      },
    );
    // Servers an addon may reach are typed by the user on this device, never taken from a file.
    statements.push({ sql: "DELETE FROM addon_storage WHERE key = '$servers'" });
    // Nor is the file believed about where a removed addon's data came from.
    statements.push({
      sql: `UPDATE addon_storage SET valueJson = json_object(
              'version', CAST(coalesce(json_extract(valueJson, '$.version'), '') AS TEXT),
              'origin', json('{"kind":"backup"}')) WHERE key = '$from'`,
    });
    statements.push({ sql: "UPDATE messages SET status = 'stopped' WHERE status = 'streaming'" });
    if (manifest.schemaVersion < schema.version) {
      statements.push(...migrationStatements(schema, manifest.schemaVersion));
    }
    await bridge.batch("work", statements);
    await checkMessageLinks(bridge);
    const fileRows = await bridge.query("work", "SELECT hash FROM files");
    const shipped = new Set(manifest.files.map((f) => f.hash));
    if (fileRows.some((r) => !shipped.has(String(r.hash)))) {
      throw new BackupError("DAMAGED_BACKUP", "The backup lists a file it doesn't contain");
    }
    await bridge.promoteWork("restore");
    return { strangeAddons: [...strangers].map(String) };
  } catch (error) {
    await bridge.discardWork();
    throw error;
  }
}

/**
 * Every message's chain of parents must end at a root, and every remembered child and leaf must
 * point at a message of the same story. Otherwise walking the story would never stop.
 */
async function checkMessageLinks(bridge: DatabaseBridge): Promise<void> {
  const rows = await bridge.query("work", "SELECT id, parentMessageId FROM messages");
  const parent = new Map(rows.map((r) => [String(r.id), r.parentMessageId as string | null]));
  const done = new Set<string>();
  for (const start of parent.keys()) {
    const seen = new Set<string>();
    let at: string | null | undefined = start;
    while (at && !done.has(at)) {
      if (seen.has(at)) throw new BackupError("DAMAGED_BACKUP", "A story in the backup loops");
      seen.add(at);
      at = parent.get(at);
    }
    for (const id of seen) done.add(id);
  }
  const stray = await bridge.query(
    "work",
    `SELECT 1 AS x FROM messages m
       WHERE m.lastChildId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages c
         WHERE c.id = m.lastChildId AND c.chatId = m.chatId AND c.parentMessageId = m.id)
     UNION ALL
     SELECT 1 FROM chats ch
       WHERE (ch.currentLeafId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages c
               WHERE c.id = ch.currentLeafId AND c.chatId = ch.id))
          OR (ch.lastRootId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages c
               WHERE c.id = ch.lastRootId AND c.chatId = ch.id AND c.parentMessageId IS NULL))
     LIMIT 1`,
  );
  if (stray.length > 0) {
    throw new BackupError("DAMAGED_BACKUP", "A story in the backup points at missing messages");
  }
}

/** What a restore would replace, for the warning before it. */
export async function currentCounts(bridge: DatabaseBridge): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ["chats", "characters", "personas", "lorebooks", "presets", "connections"]) {
    const row = (await bridge.query("main", `SELECT count(*) AS n FROM ${table}`))[0];
    out[table] = Number(row?.n ?? 0);
  }
  return out;
}
