import type { FilesystemPlugin } from "@capacitor/filesystem";
import type { CapacitorSQLitePlugin } from "@capacitor-community/sqlite";
import type { DbFileSystem, SqlConnection } from "../db-host.js";
import type { SqlRow, SqlValue } from "../types.js";
import { ignoreMissing } from "./files.js";

/** The plugin adds this to every database name. */
const SUFFIX = "SQLite.db";
const SIDE_FILES = ["", "-wal", "-shm", "-journal"];

/**
 * Database files through `@capacitor-community/sqlite`. The plugin rewrites statements that use
 * RETURNING, or columns named `last_modified` or `sql_deleted`, so our SQL must not use them.
 */
export function createCapacitorDbFiles(
  sqlite: CapacitorSQLitePlugin,
  filesystem: FilesystemPlugin,
): DbFileSystem {
  let folder: string | undefined;
  const path = (name: string) => {
    if (!folder) throw new Error("No database has been opened yet");
    return `${folder}${name}${SUFFIX}`;
  };

  return {
    journalMode: "wal",
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    vacuumTarget: (name) => path(name).replace(/^file:\/\//, ""),
    async prepare() {
      await sqlite.checkConnectionsConsistency({ dbNames: [], openModes: [] });
    },
    async open(database): Promise<SqlConnection> {
      await sqlite.createConnection({
        database,
        version: 1,
        encrypted: false,
        mode: "no-encryption",
        readonly: false,
      });
      const close = () => sqlite.closeConnection({ database, readonly: false });
      try {
        await sqlite.open({ database, readonly: false });
        if (!folder) {
          const { url } = await sqlite.getUrl({ database, readonly: false });
          if (!url) throw new Error("The plugin did not say where the database is");
          folder = url.slice(0, url.lastIndexOf("/") + 1);
        }
      } catch (error) {
        await close();
        throw error;
      }
      return {
        async all(statement, params) {
          const result = await sqlite.query({
            database,
            statement,
            values: [...params],
            readonly: false,
          });
          const rows = (result.values ?? []) as SqlRow[];
          // On an iPhone the plugin puts a row with only the column names first.
          return rows[0] && "ios_columns" in rows[0] ? rows.slice(1) : rows;
        },
        async run(statement, params) {
          await sqlite.run({
            database,
            statement,
            values: [...params] as SqlValue[],
            transaction: false,
            returnMode: "no",
            readonly: false,
          });
        },
        async batch(statements) {
          if (statements.length === 0) return;
          await sqlite.executeSet({
            database,
            set: statements.map((s) => ({ statement: s.sql, values: [...(s.params ?? [])] })),
            transaction: true,
            returnMode: "no",
            readonly: false,
          });
        },
        close,
      };
    },
    async list() {
      const { files } = await filesystem.readdir({ path: folder as string });
      return files
        .filter((f) => f.name.endsWith(SUFFIX))
        .map((f) => f.name.slice(0, -SUFFIX.length));
    },
    async size(name) {
      return (await filesystem.stat({ path: path(name) })).size;
    },
    async remove(name) {
      for (const side of SIDE_FILES) {
        await ignoreMissing(filesystem.deleteFile({ path: `${path(name)}${side}` }));
      }
    },
  };
}
