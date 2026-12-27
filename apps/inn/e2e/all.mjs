// Runs all independent end-to-end suites side by side (`run.mjs` core + draw, and `sync.mjs`
// s3 + joining + webdav + relay). Each part owns its own temp directory, ports and Electron
// processes, so they never interfere.
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const PARTS = [
  { name: "run:core", args: [join(here, "run.mjs"), "core"] },
  { name: "run:draw", args: [join(here, "run.mjs"), "draw"] },
  { name: "sync:webdav", args: [join(here, "sync.mjs"), "webdav"] },
  { name: "sync:relay", args: [join(here, "sync.mjs"), "relay"] },
  { name: "sync:s3", args: [join(here, "sync.mjs"), "s3"] },
  { name: "sync:joining", args: [join(here, "sync.mjs"), "joining"] },
];

const env = { ...process.env };
// Electron refuses to start as a browser if ELECTRON_RUN_AS_NODE leaked from a host process.
delete env.ELECTRON_RUN_AS_NODE;

// Cap at 3 concurrent suites so macOS WindowServer and Wrangler aren't starved by too many
// simultaneous Electron instances, while still cutting serial runtime by ~3x.
const maxParallel = Math.min(3, Math.max(1, availableParallelism() - 1));
const PART_TIMEOUT_MS = 90_000;

function runPart({ name, args }) {
  const started = Date.now();
  const child = spawn(process.execPath, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const chunks = [];
  child.stdout.on("data", (d) => chunks.push(d));
  child.stderr.on("data", (d) => chunks.push(d));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch {}
  }, PART_TIMEOUT_MS);
  return new Promise((resolve) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({
        name,
        code: 1,
        ms: Date.now() - started,
        output: `${Buffer.concat(chunks).toString("utf8")}\n${error.message}`,
      });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      const ms = Date.now() - started;
      const exitCode = timedOut ? 1 : (code ?? 1);
      const mark = exitCode === 0 ? "✓" : "✗";
      const note = timedOut ? " (timed out)" : "";
      console.log(`${mark} ${name} (${(ms / 1000).toFixed(2)}s)${note}`);
      resolve({
        name,
        code: exitCode,
        ms,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

const started = Date.now();
const queue = [...PARTS];
const results = [];
const workers = Array.from({ length: maxParallel }, async () => {
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) break;
    results.push(await runPart(next));
  }
});
await Promise.all(workers);

const failed = results.filter((r) => r.code !== 0);
if (failed.length > 0) {
  for (const r of failed) {
    console.error(`\n--- ${r.name} failed (exit ${r.code}) ---`);
    console.error(r.output.trimEnd());
  }
  process.exit(1);
}

console.log(
  `All ${PARTS.length} E2E suites passed in ${((Date.now() - started) / 1000).toFixed(2)}s.`,
);
