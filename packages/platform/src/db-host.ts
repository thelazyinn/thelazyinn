import { PlatformError } from "./errors.js";
import { checkStatement } from "./sql-guard.js";
import type { DbName, PromoteReason, SafetyCopy, SqlRow, SqlStatement, SqlValue } from "./types.js";

/** One open SQLite connection, as each SQLite build exposes it. Synchronous on every host. */
export type SqlConnection = {
  exec(sql: string): void;
  all(sql: string, params: readonly SqlValue[]): SqlRow[];
  run(sql: string, params: readonly SqlValue[]): void;
  close(): void;
};

/** Where database files live: a folder on desktop, an OPFS pool on the web. */
export type DbFileSystem = {
  open(name: string): SqlConnection;
  remove(name: string): void;
  list(): string[];
  size(name: string): number;
  /** The text to put in `VACUUM INTO ?` so the copy lands in file `name`. */
  vacuumTarget(name: string): string;
  /** "wal" where the build supports it. The web's OPFS pool does not. */
  journalMode: "wal" | "delete";
  newId(): string;
  now(): number;
};

const META = "meta";

type MetaRow = {
  name: string;
  role: "current" | "work" | "safety";
  reason: string;
  createdAt: number;
};

function dbError(error: unknown, what: string): PlatformError {
  if (error instanceof PlatformError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/SQLITE_FULL|database or disk is full/i.test(message)) {
    return new PlatformError("STORAGE_FULL", `${what}: ${message}`, { cause: error });
  }
  return new PlatformError("DB_ERROR", `${what}: ${message}`, { cause: error });
}

/**
 * The database rules from `platform-bridge.md`, shared by every host that runs SQLite in-process:
 * `query` is read-only, `batch` commits all or nothing, and the whole database is replaced only by
 * promoting a checked `work` copy. A small `meta` database names the current file, so promoting is
 * one committed transaction: a crash leaves either the old database or the new one.
 */
export class DbHostCore {
  private meta: SqlConnection | undefined;
  private main: SqlConnection | undefined;
  private work: SqlConnection | undefined;
  private workName: string | undefined;

  constructor(private readonly fs: DbFileSystem) {}

  get isOpen(): boolean {
    return this.main !== undefined;
  }

  open(): void {
    if (this.main) return;
    try {
      const meta = this.fs.open(META);
      meta.exec(
        "CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('current','work','safety')), reason TEXT NOT NULL, createdAt INTEGER NOT NULL) STRICT",
      );
      this.meta = meta;
      meta.exec("BEGIN IMMEDIATE");
      try {
        meta.run("DELETE FROM files WHERE role = 'work'", []);
        if (!this.currentName()) {
          meta.run("INSERT INTO files VALUES (?, 'current', 'setup', ?)", [
            `db-${this.fs.newId()}`,
            this.fs.now(),
          ]);
        }
        meta.exec("COMMIT");
      } catch (error) {
        meta.exec("ROLLBACK");
        throw error;
      }
      const known = new Set(this.rows().map((r) => r.name));
      for (const name of this.fs.list()) {
        if (name !== META && !known.has(name)) this.fs.remove(name);
      }
      this.main = this.connect(this.requireCurrent(), true);
    } catch (error) {
      this.close();
      throw dbError(error, "Could not open the database");
    }
  }

  close(): void {
    this.work?.close();
    this.main?.close();
    this.meta?.close();
    this.work = undefined;
    this.workName = undefined;
    this.main = undefined;
    this.meta = undefined;
  }

  private rows(): MetaRow[] {
    if (!this.meta) throw new PlatformError("DB_CLOSED", "The database is not open");
    return this.meta.all("SELECT name, role, reason, createdAt FROM files", []) as MetaRow[];
  }

  private currentName(): string | undefined {
    return this.rows().find((r) => r.role === "current")?.name;
  }

  private requireCurrent(): string {
    const name = this.currentName();
    if (!name) throw new PlatformError("DB_ERROR", "No current database is recorded");
    return name;
  }

  private connect(name: string, isMain: boolean): SqlConnection {
    const conn = this.fs.open(name);
    conn.exec("PRAGMA secure_delete = ON");
    conn.exec(`PRAGMA foreign_keys = ${isMain ? "ON" : "OFF"}`);
    if (this.fs.journalMode === "wal") conn.exec("PRAGMA journal_mode = WAL");
    conn.exec("PRAGMA busy_timeout = 5000");
    return conn;
  }

  private conn(db: DbName): SqlConnection {
    const conn = db === "main" ? this.main : this.work;
    if (!conn) {
      throw new PlatformError(
        "DB_CLOSED",
        db === "main" ? "The database is not open" : "There is no work database",
      );
    }
    return conn;
  }

  query(db: DbName, sql: string, params: readonly SqlValue[] = []): SqlRow[] {
    checkStatement(sql);
    const conn = this.conn(db);
    conn.exec("PRAGMA query_only = ON");
    try {
      return conn.all(sql, params);
    } catch (error) {
      throw dbError(error, "Query failed");
    } finally {
      conn.exec("PRAGMA query_only = OFF");
    }
  }

  batch(db: DbName, statements: readonly SqlStatement[], options?: { erase?: boolean }): void {
    for (const statement of statements) checkStatement(statement.sql);
    const conn = this.conn(db);
    try {
      conn.exec("BEGIN IMMEDIATE");
    } catch (error) {
      throw dbError(error, "Could not start saving");
    }
    try {
      for (const statement of statements) conn.run(statement.sql, statement.params ?? []);
      conn.exec("COMMIT");
    } catch (error) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // SQLite already rolled back after some errors; the original error is what matters.
      }
      throw dbError(error, "Saving failed, nothing was changed");
    }
    if (options?.erase && this.fs.journalMode === "wal") {
      conn.all("PRAGMA wal_checkpoint(TRUNCATE)", []);
    }
  }

  createWork(from: "empty" | "main"): void {
    this.discardWork();
    const name = `db-${this.fs.newId()}`;
    const meta = this.meta;
    if (!meta) throw new PlatformError("DB_CLOSED", "The database is not open");
    meta.run("INSERT INTO files VALUES (?, 'work', ?, ?)", [name, from, this.fs.now()]);
    try {
      if (from === "main") {
        this.conn("main").run("VACUUM INTO ?", [this.fs.vacuumTarget(name)]);
      }
      this.work = this.connect(name, false);
      this.workName = name;
    } catch (error) {
      meta.run("DELETE FROM files WHERE name = ?", [name]);
      this.fs.remove(name);
      throw dbError(error, "Could not make a working copy");
    }
  }

  discardWork(): void {
    const name = this.workName;
    this.work?.close();
    this.work = undefined;
    this.workName = undefined;
    if (name) {
      this.meta?.run("DELETE FROM files WHERE name = ?", [name]);
      this.fs.remove(name);
    }
  }

  /** Checks every link and the file itself. Throws DB_CHECK_FAILED with what went wrong. */
  private check(conn: SqlConnection): void {
    const integrity = conn.all("PRAGMA integrity_check", []);
    const first = integrity[0] ? Object.values(integrity[0])[0] : undefined;
    if (integrity.length !== 1 || first !== "ok") {
      throw new PlatformError("DB_CHECK_FAILED", `The database file is damaged: ${String(first)}`);
    }
    const links = conn.all("PRAGMA foreign_key_check", []);
    if (links.length > 0) {
      const sample = links[0] as { table?: SqlValue; parent?: SqlValue };
      throw new PlatformError(
        "DB_CHECK_FAILED",
        `${links.length} broken links, the first in ${String(sample.table)} to ${String(sample.parent)}`,
      );
    }
    const hasSearch = conn.all(
      "SELECT 1 AS x FROM sqlite_schema WHERE name = 'message_search' AND type = 'table'",
      [],
    );
    if (hasSearch.length > 0) {
      try {
        conn.run(
          "INSERT INTO message_search(message_search, rank) VALUES ('integrity-check', 1)",
          [],
        );
      } catch (error) {
        throw new PlatformError("DB_CHECK_FAILED", "The search index does not match the messages", {
          cause: error,
        });
      }
    }
  }

  promoteWork(reason: PromoteReason): void {
    const work = this.work;
    const workName = this.workName;
    const meta = this.meta;
    if (!work || !workName || !meta)
      throw new PlatformError("DB_CLOSED", "There is no work database");
    this.check(work);
    work.close();
    this.work = undefined;
    this.workName = undefined;
    const oldName = this.requireCurrent();
    meta.exec("BEGIN IMMEDIATE");
    try {
      if (reason === "setup") {
        meta.run("DELETE FROM files WHERE name = ?", [oldName]);
      } else {
        meta.run("UPDATE files SET role = 'safety', reason = ?, createdAt = ? WHERE name = ?", [
          reason,
          this.fs.now(),
          oldName,
        ]);
      }
      meta.run("UPDATE files SET role = 'current' WHERE name = ?", [workName]);
      meta.exec("COMMIT");
    } catch (error) {
      meta.exec("ROLLBACK");
      this.fs.remove(workName);
      throw dbError(error, "Could not switch to the new database");
    }
    this.main?.close();
    this.main = this.connect(workName, true);
    if (reason === "setup") this.fs.remove(oldName);
  }

  listSafetyCopies(): SafetyCopy[] {
    return this.rows()
      .filter((r) => r.role === "safety")
      .map((r) => ({
        id: r.name,
        reason: r.reason,
        createdAt: r.createdAt,
        bytes: this.fs.size(r.name),
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  restoreSafetyCopy(id: string): void {
    const meta = this.meta;
    if (!meta) throw new PlatformError("DB_CLOSED", "The database is not open");
    if (!this.rows().some((r) => r.name === id && r.role === "safety")) {
      throw new PlatformError("DB_ERROR", "That safety copy no longer exists");
    }
    const candidate = this.fs.open(id);
    try {
      this.check(candidate);
    } finally {
      candidate.close();
    }
    const oldName = this.requireCurrent();
    meta.exec("BEGIN IMMEDIATE");
    try {
      meta.run(
        "UPDATE files SET role = 'safety', reason = 'replaced', createdAt = ? WHERE name = ?",
        [this.fs.now(), oldName],
      );
      meta.run("UPDATE files SET role = 'current' WHERE name = ?", [id]);
      meta.exec("COMMIT");
    } catch (error) {
      meta.exec("ROLLBACK");
      throw dbError(error, "Could not restore the safety copy");
    }
    this.main?.close();
    this.main = this.connect(id, true);
  }

  deleteSafetyCopy(id: string): void {
    const meta = this.meta;
    if (!meta) throw new PlatformError("DB_CLOSED", "The database is not open");
    if (!this.rows().some((r) => r.name === id && r.role === "safety")) return;
    meta.run("DELETE FROM files WHERE name = ?", [id]);
    this.fs.remove(id);
  }
}
