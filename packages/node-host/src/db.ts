import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import {
  type DbFileSystem,
  DbHostCore,
  type SqlConnection,
  type SqlRow,
  type SqlValue,
} from "@thelazyinn/platform";

const MAX_CACHED_STATEMENTS = 256;

function toRow(row: Record<string, unknown>): SqlRow {
  const out: SqlRow = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === "bigint" ? Number(v) : (v as SqlValue);
  }
  return out;
}

function connection(path: string): SqlConnection {
  const db = new DatabaseSync(path);
  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    const cached = statements.get(sql);
    if (cached) {
      // Refresh insertion order for simple LRU eviction.
      statements.delete(sql);
      statements.set(sql, cached);
      return cached;
    }
    const stmt = db.prepare(sql);
    if (statements.size >= MAX_CACHED_STATEMENTS) {
      const oldest = statements.keys().next().value;
      if (oldest !== undefined) statements.delete(oldest);
    }
    statements.set(sql, stmt);
    return stmt;
  };
  return {
    all: (sql, params) =>
      prepare(sql)
        .all(...(params as SQLInputValue[]))
        .map((r) => toRow(r as Record<string, unknown>)),
    run: (sql, params) => {
      prepare(sql).run(...(params as SQLInputValue[]));
    },
    close: () => {
      statements.clear();
      db.close();
    },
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
