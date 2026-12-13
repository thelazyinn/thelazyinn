/// <reference lib="webworker" />
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { type DbFileSystem, DbHostCore, type SqlConnection } from "../db-host.js";
import { PlatformError } from "../errors.js";
import type { SqlRow, SqlValue } from "../types.js";

export const WEB_VFS_NAME = "lazyinn";

export type DbWorkerRequest = { id: number; op: string; args: unknown[] };
export type DbWorkerResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { code?: string; name?: string; message: string } };

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Pool = Awaited<ReturnType<Sqlite3["installOpfsSAHPoolVfs"]>>;

function sahpoolFileSystem(pool: Pool): DbFileSystem {
  const path = (name: string) => `/${name}.sqlite3`;
  return {
    open(name): SqlConnection {
      const db = new pool.OpfsSAHPoolDb(path(name));
      return {
        exec: (sql) => {
          db.exec(sql);
        },
        all: (sql, params) =>
          db.exec({
            sql,
            bind: params.length > 0 ? (params as SqlValue[]) : undefined,
            returnValue: "resultRows",
            rowMode: "object",
          }) as SqlRow[],
        run: (sql, params) => {
          db.exec({ sql, bind: params.length > 0 ? (params as SqlValue[]) : undefined });
        },
        close: () => db.close(),
      };
    },
    remove(name) {
      for (const suffix of ["", "-journal"]) pool.unlink(`${path(name)}${suffix}`);
    },
    list: () =>
      pool
        .getFileNames()
        .filter((f) => f.endsWith(".sqlite3"))
        .map((f) => f.slice(1, -".sqlite3".length)),
    size: (name) => pool.exportFile(path(name)).byteLength,
    vacuumTarget: (name) => `file:${path(name)}?vfs=${WEB_VFS_NAME}`,
    journalMode: "delete",
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
  };
}

/** Runs the database in this worker. The app's worker file calls this and nothing else. */
export function runDbWorker(
  scope: DedicatedWorkerGlobalScope = self as DedicatedWorkerGlobalScope,
) {
  let sqlite3: Sqlite3 | undefined;
  let pool: Pool | undefined;
  let host: DbHostCore | undefined;

  async function ensurePool(): Promise<Pool> {
    if (pool) {
      if (pool.isPaused()) await pool.unpauseVfs();
      return pool;
    }
    sqlite3 ??= await sqlite3InitModule();
    // The library accepts forceReinitIfPreviouslyFailed but its types don't list it yet.
    const poolOptions = {
      name: WEB_VFS_NAME,
      initialCapacity: 16,
      preserveOnInitFailure: true,
      forceReinitIfPreviouslyFailed: true,
    };
    const deadline = Date.now() + 10_000;
    for (;;) {
      try {
        pool = await sqlite3.installOpfsSAHPoolVfs(poolOptions);
        return pool;
      } catch (error) {
        // Another window may still be letting go of its file handles.
        if (Date.now() > deadline) {
          throw new PlatformError("DB_IN_USE", "Another window still holds the database", {
            cause: error,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

  const ops: Record<string, (...args: never[]) => unknown> = {
    async open() {
      const p = await ensurePool();
      await p.reserveMinimumCapacity(16);
      host ??= new DbHostCore(sahpoolFileSystem(p));
      host.open();
      return true;
    },
    close() {
      host?.close();
      host = undefined;
      if (pool && !pool.isPaused()) pool.pauseVfs();
      return true;
    },
    query: (db: "main" | "work", sql: string, params: SqlValue[]) => need().query(db, sql, params),
    batch: (db: "main" | "work", statements: never, options: never) =>
      need().batch(db, statements, options),
    async createWork(from: "empty" | "main") {
      const h = need();
      if (pool) await pool.reserveMinimumCapacity(Number(pool.getFileCount()) * 2 + 8);
      h.createWork(from);
    },
    promoteWork: (reason: never) => need().promoteWork(reason),
    discardWork: () => need().discardWork(),
    listSafetyCopies: () => need().listSafetyCopies(),
    restoreSafetyCopy: (id: string) => need().restoreSafetyCopy(id),
    deleteSafetyCopy: (id: string) => need().deleteSafetyCopy(id),
  };

  function need(): DbHostCore {
    if (!host?.isOpen) throw new PlatformError("DB_CLOSED", "The database is not open");
    return host;
  }

  let queue: Promise<unknown> = Promise.resolve();
  scope.onmessage = (event: MessageEvent<DbWorkerRequest>) => {
    const { id, op, args } = event.data;
    queue = queue.then(async () => {
      try {
        const fn = ops[op];
        if (!fn) throw new PlatformError("DB_ERROR", `Unknown database operation ${op}`);
        const value = await (fn as (...a: unknown[]) => unknown)(...args);
        scope.postMessage({ id, ok: true, value } satisfies DbWorkerResponse);
      } catch (error) {
        const e = error as { code?: string; name?: string; message?: string };
        scope.postMessage({
          id,
          ok: false,
          error: { code: e.code, name: e.name, message: e.message ?? String(error) },
        } satisfies DbWorkerResponse);
      }
    });
  };
}
