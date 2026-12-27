import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Cap worker threads so parallel test runs don't saturate all cores/RAM alongside editors or agents.
// A CI runner has nothing else to do, so it uses every core.
const maxThreads = process.env.CI
  ? availableParallelism()
  : Math.max(2, Math.min(4, Math.floor(availableParallelism() / 2)));

export default defineConfig({
  resolve: {
    conditions: ["@thelazyinn/source", "knapsync-source", "import", "module", "browser", "default"],
  },
  ssr: {
    resolve: {
      conditions: ["@thelazyinn/source", "knapsync-source", "node", "import", "default"],
    },
  },
  test: {
    pool: "threads",
    poolOptions: {
      threads: { maxThreads },
    },
    include: [
      "packages/**/tests/**/*.test.ts",
      "apps/**/tests/**/*.test.{ts,tsx}",
      "scripts/tests/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**"],
    environment: "node",
  },
});
