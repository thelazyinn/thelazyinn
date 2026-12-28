import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ isPaused: false, refusals: 0 }));

vi.mock("@sqlite.org/sqlite-wasm", () => {
  class PoolDb {
    private readonly db = new DatabaseSync(":memory:");
    exec({ sql, bind = [] }: { sql: string; bind?: never[] }) {
      const statement = this.db.prepare(sql);
      return statement.all(...bind);
    }
    close() {
      this.db.close();
    }
  }
  const pool = {
    OpfsSAHPoolDb: PoolDb,
    isPaused: () => files.isPaused,
    pauseVfs: () => {
      files.isPaused = true;
    },
    unpauseVfs: async () => {
      if (files.refusals > 0) {
        files.refusals -= 1;
        throw new Error("Access Handles cannot be created");
      }
      files.isPaused = false;
    },
    reserveMinimumCapacity: async () => 16,
    getFileNames: () => [],
    unlink: () => true,
  };
  return { default: async () => ({ installOpfsSAHPoolVfs: async () => pool }) };
});

const { runDbWorker } = await import("../src/web/db-worker.js");

function worker() {
  const answers = new Map<number, (answer: { ok: boolean; error?: unknown }) => void>();
  const scope = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (answer: { id: number; ok: boolean }) => answers.get(answer.id)?.(answer),
  };
  runDbWorker(scope as unknown as DedicatedWorkerGlobalScope);
  let id = 0;
  return (op: string) =>
    new Promise<{ ok: boolean; error?: unknown }>((resolve) => {
      id += 1;
      answers.set(id, resolve);
      scope.onmessage?.({ data: { id, op, args: [] } });
    });
}

describe("the database in the browser", () => {
  it("keeps trying to take the files back while another window lets go of them", async () => {
    const ask = worker();
    expect(await ask("open")).toMatchObject({ ok: true });
    expect(await ask("close")).toMatchObject({ ok: true });
    files.refusals = 2;
    expect(await ask("open")).toMatchObject({ ok: true });
    expect(files.refusals).toBe(0);
  });
});
