import { PlatformError } from "./errors.js";
import { checkStatement } from "./sql-guard.js";
import type { DbName, PromoteReason, SafetyCopy, SqlRow, SqlStatement, SqlValue } from "./types.js";

type Awaitable<T> = T | Promise<T>;

/** One open SQLite connection, as each SQLite build exposes it. */
export type SqlConnection = {
  all(sql: string, params: readonly SqlValue[]): Awaitable<SqlRow[]>;
  run(sql: string, params: readonly SqlValue[]): Awaitable<void>;
  /**
   * Runs every statement or none. Only for hosts where the page can disappear between two calls;
   * the others get BEGIN, the statements and COMMIT through `run`.
   */
  batch?(statements: readonly SqlStatement[]): Promise<void>;
  close(): Awaitable<void>;
};

/** Where database files live: a folder on desktop and Android, an OPFS pool on the web. */
export type DbFileSystem = {
  /** Runs before anything is opened, to let go of what an earlier page left open. */
  prepare?(): Promise<void>;
  open(name: string): Awaitable<SqlConnection>;
  remove(name: string): Awaitable<void>;
  list(): Awaitable<string[]>;
  size(name: string): Awaitable<number>;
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
 * The database rules from `platform-bridge.md`, shared by every host: `query` is read-only, `batch`
 * commits all or nothing, and the whole database is replaced only by promoting a checked `work`
 * copy. A small `meta` database names the current file, so promoting is one committed
 * transaction: a crash leaves either the old database or the new one.
 *
 * Calls run one at a time in the order they arrive, so nothing lands inside another call's
 * transaction or between its PRAGMAs.
 */
export class DbHostCore {
  private meta: SqlConnection | undefined;
  private main: SqlConnection | undefined;
  private work: SqlConnection | undefined;
  private workName: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly fs: DbFileSystem) {}

  get isOpen(): boolean {
    return this.main !== undefined;
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  open(): Promise<void> {
    return this.inTurn(async () => {
      if (this.main) return;
      try {
        await this.fs.prepare?.();
        const meta = await this.fs.open(META);
        this.meta = meta;
        await meta.run(
          "CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('current','work','safety')), reason TEXT NOT NULL, createdAt INTEGER NOT NULL) STRICT",
          [],
        );
        await this.transact(meta, [
          { sql: "DELETE FROM files WHERE role = 'work'" },
          {
            sql: "INSERT INTO files SELECT ?, 'current', 'setup', ? WHERE NOT EXISTS (SELECT 1 FROM files WHERE role = 'current')",
            params: [`db-${this.fs.newId()}`, this.fs.now()],
          },
        ]);
        const known = new Set((await this.rows()).map((r) => r.name));
        for (const name of await this.fs.list()) {
          if (name !== META && !known.has(name)) await this.fs.remove(name);
        }
        this.main = await this.connect(await this.requireCurrent(), true);
      } catch (error) {
        await this.closeAll();
        throw dbError(error, "Could not open the database");
      }
    });
  }

  close(): Promise<void> {
    return this.inTurn(() => this.closeAll());
  }

  private async closeAll(): Promise<void> {
    const open = [this.work, this.main, this.meta];
    this.work = undefined;
    this.workName = undefined;
    this.main = undefined;
    this.meta = undefined;
    for (const conn of open) await conn?.close();
  }

  private needMeta(): SqlConnection {
    if (!this.meta) throw new PlatformError("DB_CLOSED", "The database is not open");
    return this.meta;
  }

  private async rows(): Promise<MetaRow[]> {
    const rows = await this.needMeta().all("SELECT name, role, reason, createdAt FROM files", []);
    return rows as MetaRow[];
  }

  private async requireCurrent(): Promise<string> {
    const name = (await this.rows()).find((r) => r.role === "current")?.name;
    if (!name) throw new PlatformError("DB_ERROR", "No current database is recorded");
    return name;
  }

  private async connect(name: string, isMain: boolean): Promise<SqlConnection> {
    const conn = await this.fs.open(name);
    await conn.all("PRAGMA secure_delete = ON", []);
    await conn.run(`PRAGMA foreign_keys = ${isMain ? "ON" : "OFF"}`, []);
    if (this.fs.journalMode === "wal") {
      await conn.all("PRAGMA journal_mode = WAL", []);
      // WAL mode stays corruption-free and app-crash-safe with NORMAL without per-commit fsyncs.
      await conn.run("PRAGMA synchronous = NORMAL", []);
    }
    await conn.all("PRAGMA busy_timeout = 5000", []);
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

  private async transact(conn: SqlConnection, statements: readonly SqlStatement[]): Promise<void> {
    if (conn.batch) return conn.batch(statements);
    await conn.run("BEGIN IMMEDIATE", []);
    try {
      for (const statement of statements) await conn.run(statement.sql, statement.params ?? []);
      await conn.run("COMMIT", []);
    } catch (error) {
      try {
        await conn.run("ROLLBACK", []);
      } catch {
        // SQLite already rolled back after some errors; the original error is what matters.
      }
      throw error;
    }
  }

  query(db: DbName, sql: string, params: readonly SqlValue[] = []): Promise<SqlRow[]> {
    return this.inTurn(async () => {
      checkStatement(sql);
      const conn = this.conn(db);
      await conn.run("PRAGMA query_only = ON", []);
      try {
        return await conn.all(sql, params);
      } catch (error) {
        throw dbError(error, "Query failed");
      } finally {
        await conn.run("PRAGMA query_only = OFF", []);
      }
    });
  }

  batch(
    db: DbName,
    statements: readonly SqlStatement[],
    options?: { erase?: boolean },
  ): Promise<void> {
    return this.inTurn(async () => {
      for (const statement of statements) checkStatement(statement.sql);
      const conn = this.conn(db);
      try {
        await this.transact(conn, statements);
      } catch (error) {
        throw dbError(error, "Saving failed, nothing was changed");
      }
      if (options?.erase && this.fs.journalMode === "wal") {
        await conn.all("PRAGMA wal_checkpoint(TRUNCATE)", []);
      }
    });
  }

  createWork(from: "empty" | "main"): Promise<void> {
    return this.inTurn(async () => {
      await this.dropWork();
      const name = `db-${this.fs.newId()}`;
      const meta = this.needMeta();
      await meta.run("INSERT INTO files VALUES (?, 'work', ?, ?)", [name, from, this.fs.now()]);
      try {
        if (from === "main") {
          await this.conn("main").run("VACUUM INTO ?", [this.fs.vacuumTarget(name)]);
        }
        this.work = await this.connect(name, false);
        this.workName = name;
      } catch (error) {
        await meta.run("DELETE FROM files WHERE name = ?", [name]);
        await this.fs.remove(name);
        throw dbError(error, "Could not make a working copy");
      }
    });
  }

  discardWork(): Promise<void> {
    return this.inTurn(() => this.dropWork());
  }

  private async dropWork(): Promise<void> {
    const name = this.workName;
    await this.work?.close();
    this.work = undefined;
    this.workName = undefined;
    if (name) {
      await this.meta?.run("DELETE FROM files WHERE name = ?", [name]);
      await this.fs.remove(name);
    }
  }

  /** Checks every link and the file itself. Throws DB_CHECK_FAILED with what went wrong. */
  private async check(conn: SqlConnection): Promise<void> {
    const integrity = await conn.all("PRAGMA integrity_check", []);
    const first = integrity[0] ? Object.values(integrity[0])[0] : undefined;
    if (integrity.length !== 1 || first !== "ok") {
      throw new PlatformError("DB_CHECK_FAILED", `The database file is damaged: ${String(first)}`);
    }
    const links = await conn.all("PRAGMA foreign_key_check", []);
    if (links.length > 0) {
      const sample = links[0] as { table?: SqlValue; parent?: SqlValue };
      throw new PlatformError(
        "DB_CHECK_FAILED",
        `${links.length} broken links, the first in ${String(sample.table)} to ${String(sample.parent)}`,
      );
    }
    const hasSearch = await conn.all(
      "SELECT 1 AS x FROM sqlite_schema WHERE name = 'message_search' AND type = 'table'",
      [],
    );
    if (hasSearch.length > 0) {
      try {
        await conn.run(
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

  promoteWork(reason: PromoteReason): Promise<void> {
    return this.inTurn(async () => {
      const work = this.work;
      const workName = this.workName;
      if (!work || !workName) throw new PlatformError("DB_CLOSED", "There is no work database");
      const meta = this.needMeta();
      await this.check(work);
      await work.close();
      this.work = undefined;
      this.workName = undefined;
      const oldName = await this.requireCurrent();
      const retire: SqlStatement =
        reason === "setup"
          ? { sql: "DELETE FROM files WHERE name = ?", params: [oldName] }
          : {
              sql: "UPDATE files SET role = 'safety', reason = ?, createdAt = ? WHERE name = ?",
              params: [reason, this.fs.now(), oldName],
            };
      try {
        await this.transact(meta, [
          retire,
          { sql: "UPDATE files SET role = 'current' WHERE name = ?", params: [workName] },
        ]);
      } catch (error) {
        await this.fs.remove(workName);
        throw dbError(error, "Could not switch to the new database");
      }
      await this.main?.close();
      this.main = await this.connect(workName, true);
      if (reason === "setup") await this.fs.remove(oldName);
    });
  }

  listSafetyCopies(): Promise<SafetyCopy[]> {
    return this.inTurn(async () => {
      const copies: SafetyCopy[] = [];
      for (const { name, role, reason, createdAt } of await this.rows()) {
        if (role !== "safety") continue;
        copies.push({ id: name, reason, createdAt, bytes: await this.fs.size(name) });
      }
      return copies.sort((a, b) => b.createdAt - a.createdAt);
    });
  }

  private async isSafetyCopy(id: string): Promise<boolean> {
    return (await this.rows()).some((r) => r.name === id && r.role === "safety");
  }

  restoreSafetyCopy(id: string): Promise<void> {
    return this.inTurn(async () => {
      const meta = this.needMeta();
      if (!(await this.isSafetyCopy(id))) {
        throw new PlatformError("DB_ERROR", "That safety copy no longer exists");
      }
      const candidate = await this.fs.open(id);
      try {
        await this.check(candidate);
      } finally {
        await candidate.close();
      }
      const oldName = await this.requireCurrent();
      try {
        await this.transact(meta, [
          {
            sql: "UPDATE files SET role = 'safety', reason = 'replaced', createdAt = ? WHERE name = ?",
            params: [this.fs.now(), oldName],
          },
          { sql: "UPDATE files SET role = 'current' WHERE name = ?", params: [id] },
        ]);
      } catch (error) {
        throw dbError(error, "Could not restore the safety copy");
      }
      await this.main?.close();
      this.main = await this.connect(id, true);
    });
  }

  deleteSafetyCopy(id: string): Promise<void> {
    return this.inTurn(async () => {
      const meta = this.needMeta();
      if (!(await this.isSafetyCopy(id))) return;
      await meta.run("DELETE FROM files WHERE name = ?", [id]);
      await this.fs.remove(id);
    });
  }
}
