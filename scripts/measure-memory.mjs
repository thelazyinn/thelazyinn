// Starts the built desktop app with a temporary data folder and prints its memory per process.
// Run after `pnpm build`: `node scripts/measure-memory.mjs`. Needs `ps`, so macOS or Linux.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const inn = fileURLToPath(new URL("../apps/inn/", import.meta.url));
const electron = createRequire(join(inn, "package.json"))("electron");
const data = mkdtempSync(join(tmpdir(), "lazyinn-memory-"));

const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

async function until(what, check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch {
      // Not ready yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const child = spawn(electron, [`--remote-debugging-port=${port}`, "."], {
  cwd: inn,
  env: { ...process.env, LAZYINN_USER_DATA: data },
  stdio: "ignore",
});

function snapshot() {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, rss, command]) => ({ pid: +pid, ppid: +ppid, rss: +rss, command }));
  const mine = new Set([child.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) {
      if (mine.has(row.ppid) && !mine.has(row.pid)) {
        mine.add(row.pid);
        grew = true;
      }
    }
  }
  return rows
    .filter((row) => mine.has(row.pid))
    .map((row) => {
      const type = /--type=([\w-]+)/.exec(row.command)?.[1] ?? "main";
      const sub = /--utility-sub-type=([\w.]+)/.exec(row.command)?.[1];
      return { pid: row.pid, kind: sub ? `${type}:${sub}` : type, mb: row.rss / 1024 };
    });
}

function print(label, rows) {
  console.log(`\n${label}`);
  for (const row of rows.toSorted((a, b) => b.mb - a.mb)) {
    console.log(
      `  ${row.kind.padEnd(34)} pid ${String(row.pid).padEnd(7)} ${row.mb.toFixed(0)} MB`,
    );
  }
  console.log(`  ${"total".padEnd(34)} ${" ".repeat(12)} ${total(rows).toFixed(0)} MB`);
}

const total = (rows) => rows.reduce((sum, row) => sum + row.mb, 0);

try {
  await until(
    "the window to finish loading",
    async () => {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = pages.find((t) => t.type === "page");
      if (!page) return false;
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
      });
      const answer = new Promise((resolve) => {
        ws.onmessage = (event) => resolve(JSON.parse(event.data));
      });
      ws.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression: "document.readyState" },
        }),
      );
      const state = (await answer).result?.result?.value;
      ws.close();
      return state === "complete";
    },
    60_000,
  );
  print("After start", snapshot());

  let last = total(snapshot());
  const settled = await until(
    "memory to settle",
    async () => {
      await new Promise((r) => setTimeout(r, 1000));
      const now = total(snapshot());
      const steady = Math.abs(now - last) / last < 0.02;
      last = now;
      return steady;
    },
    60_000,
  ).catch(() => false);
  print(settled ? "Idle (steady within 2%)" : "Idle (did not settle within 60 s)", snapshot());
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    child.once("exit", resolve);
    setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 10_000);
  });
  rmSync(data, { recursive: true, force: true });
}
