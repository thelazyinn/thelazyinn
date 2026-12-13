import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  type DbFileSystem,
  DbHostCore,
  type SqlConnection,
  type SqlRow,
  type SqlValue,
} from "@thelazyinn/platform";

function toRow(row: Record<string, unknown>): SqlRow {
  const out: SqlRow = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === "bigint" ? Number(v) : (v as SqlValue);
  }
  return out;
}

function connection(path: string): SqlConnection {
  const db = new DatabaseSync(path);
  return {
    exec: (sql) => db.exec(sql),
    all: (sql, params) =>
      db
        .prepare(sql)
        .all(...(params as SQLInputValue[]))
        .map((r) => toRow(r as Record<string, unknown>)),
    run: (sql, params) => {
      db.prepare(sql).run(...(params as SQLInputValue[]));
    },
    close: () => db.close(),
  };
}

/** Database files in one folder, with Node's built-in SQLite (also Electron's). */
export function nodeDbFileSystem(dir: string): DbFileSystem {
  mkdirSync(dir, { recursive: true });
  const file = (name: string) => join(dir, `${name}.sqlite3`);
  return {
    open: (name) => connection(file(name)),
    remove: (name) => {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        rmSync(`${file(name)}${suffix}`, { force: true });
      }
    },
    list: () =>
      existsSync(dir)
        ? readdirSync(dir)
            .filter((f) => f.endsWith(".sqlite3"))
            .map((f) => f.slice(0, -".sqlite3".length))
        : [],
    size: (name) => {
      let total = 0;
      for (const suffix of ["", "-wal"]) {
        const p = `${file(name)}${suffix}`;
        if (existsSync(p)) total += statSync(p).size;
      }
      return total;
    },
    vacuumTarget: (name) => file(name),
    journalMode: "wal",
    newId: () => randomUUID(),
    now: () => Date.now(),
  };
}

export function createNodeDbHost(dir: string): DbHostCore {
  return new DbHostCore(nodeDbFileSystem(dir));
}
