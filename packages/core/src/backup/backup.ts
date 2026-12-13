import type {
  DatabaseBridge,
  FileStore,
  SqlRow,
  SqlStatement,
  SqlValue,
} from "@thelazyinn/platform";
import { strFromU8, strToU8, type Unzipped, unzipSync, type Zippable, zipSync } from "fflate";
import { SCHEMA_V1 } from "../db/schema.js";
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

export const BACKUP_FORMAT = "lazyinn-backup/1";

/** Tables that stay on the device: emptied in a backup, kept or emptied on restore. */
export const DEVICE_ONLY_TABLES = [
  "device_settings",
  "model_catalog",
  "drafts",
  "sent_prompts",
] as const;

/** The full schema of each version a backup can come from. */
const SCHEMAS: Readonly<Record<number, readonly string[]>> = { 1: SCHEMA_V1 };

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
     AND name <> 'message_search' AND name NOT LIKE 'message_search_%' ORDER BY name`,
  );
  return rows.map((r) => String(r.name));
}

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
    statements.push(...DEVICE_ONLY_TABLES.map((t) => ({ sql: `DELETE FROM ${t}` })));
    statements.push({ sql: "DELETE FROM addon_storage WHERE scope = 'local'" });
    // The backup carries only files that something uses.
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
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new BackupError("INVALID_FILE", "The file isn't a backup");
  }
  const raw = entries["manifest.json"];
  if (!raw) throw new BackupError("INVALID_FILE", "The file isn't a backup");
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(raw)) as BackupManifest;
  } catch {
    throw new BackupError("DAMAGED_BACKUP", "The backup's contents list can't be read");
  }
  if (manifest.format !== BACKUP_FORMAT)
    throw new BackupError("INVALID_FILE", "The file isn't a backup");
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
 */
export async function restoreBackup(
  bridge: DatabaseBridge,
  files: FileStore,
  backup: OpenedBackup,
  options: RestoreOptions = {},
): Promise<void> {
  const schema = options.schema ?? CURRENT_SCHEMA;
  const { manifest, entries } = backup;
  for (const file of manifest.files) {
    const data = entries[`files/${file.hash}`] as Uint8Array;
    await files.put(new Blob([data as Uint8Array<ArrayBuffer>]));
  }
  const deviceSettings = await bridge.query("main", "SELECT * FROM device_settings");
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
      if (!tables.has(table))
        throw new BackupError("DAMAGED_BACKUP", `The backup has an unknown table: ${table}`);
      if ((DEVICE_ONLY_TABLES as readonly string[]).includes(table)) continue;
      const columns = new Set(
        (await bridge.query("work", `PRAGMA table_info(${quote(table)})`)).map((c) =>
          String(c.name),
        ),
      );
      let rows: SqlRow[];
      try {
        rows = JSON.parse(strFromU8(entries[name] as Uint8Array)) as SqlRow[];
      } catch {
        throw new BackupError("DAMAGED_BACKUP", `The backup's ${table} can't be read`);
      }
      for (const row of rows) {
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
    statements.push(
      ...deviceSettings.map((row) => {
        const keys = Object.keys(row);
        return {
          sql: `INSERT INTO device_settings (${keys.map(quote).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
          params: keys.map((k) => row[k] as SqlValue),
        };
      }),
    );
    // Addons from a backup never run by themselves: the user approves them again on this device.
    statements.push({
      sql: "UPDATE addons SET isEnabled = 0, approvedJson = '{}' WHERE isBundled = 0",
    });
    statements.push({ sql: "UPDATE messages SET status = 'stopped' WHERE status = 'streaming'" });
    if (manifest.schemaVersion < schema.version) {
      statements.push(...migrationStatements(schema, manifest.schemaVersion));
    }
    await bridge.batch("work", statements);
    const fileRows = await bridge.query("work", "SELECT hash FROM files");
    const shipped = new Set(manifest.files.map((f) => f.hash));
    if (fileRows.some((r) => !shipped.has(String(r.hash)))) {
      throw new BackupError("DAMAGED_BACKUP", "The backup lists a file it doesn't contain");
    }
    await bridge.promoteWork("restore");
  } catch (error) {
    await bridge.discardWork();
    throw error;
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
