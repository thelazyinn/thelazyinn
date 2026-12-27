import { spawn } from "node:child_process";

// Phase 1 runs the static checks and build in parallel (tests and typecheck read `src/` and ignore
// `dist/`, so they are independent of `build`). Phase 2 gives Vitest the full machine so CPU-heavy
// builds never starve test timeouts on smaller CI runners.
const PHASE_1 = ["check:boundaries", "lint", "typecheck", "build"];
const PHASE_2 = ["test"];

function runStage(stage) {
  const started = Date.now();
  const child = spawn("pnpm", ["run", stage], {
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });

  const chunks = [];
  child.stdout.on("data", (d) => chunks.push(d));
  child.stderr.on("data", (d) => chunks.push(d));

  return new Promise((resolve) => {
    child.once("error", (error) => {
      resolve({
        stage,
        code: 1,
        ms: Date.now() - started,
        output: `${Buffer.concat(chunks).toString("utf8")}\n${error.message}`,
      });
    });
    child.once("close", (code) => {
      const ms = Date.now() - started;
      const mark = code === 0 ? "✓" : "✗";
      console.log(`${mark} ${stage} (${(ms / 1000).toFixed(2)}s)`);
      resolve({
        stage,
        code: code ?? 1,
        ms,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

async function runPhase(stages) {
  const results = await Promise.all(stages.map(runStage));
  const failed = results.filter((r) => r.code !== 0);
  if (failed.length > 0) {
    for (const r of failed) {
      console.error(`\n--- ${r.stage} failed (exit ${r.code}) ---`);
      console.error(r.output.trimEnd());
    }
    process.exit(1);
  }
}

const started = Date.now();
await runPhase(PHASE_1);
await runPhase(PHASE_2);
console.log(
  `All ${PHASE_1.length + PHASE_2.length} verify stages passed in ${((Date.now() - started) / 1000).toFixed(2)}s.`,
);
