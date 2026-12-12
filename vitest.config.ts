import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    conditions: ["@thelazyinn/source", "import", "module", "browser", "default"],
  },
  ssr: {
    resolve: {
      conditions: ["@thelazyinn/source", "node", "import", "default"],
    },
  },
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    environment: "node",
  },
});
