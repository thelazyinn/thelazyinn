import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("the CI workflow", () => {
  it("runs every step of pnpm verify", () => {
    const { scripts } = JSON.parse(read("package.json"));
    const workflow = read(".github/workflows/ci.yml");
    for (const step of scripts.verify.split("&&")) {
      expect(workflow).toContain(`run: ${step.trim()}`);
    }
  });
});
