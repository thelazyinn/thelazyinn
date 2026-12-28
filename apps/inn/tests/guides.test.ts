import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GUIDE_PAGES } from "../src/lib/guidePages";

describe("the info buttons", () => {
  it.each(GUIDE_PAGES)("lead to a page that exists: %s", (page) => {
    const file = new URL(`../../site/src/content/docs/docs/guide/${page}.md`, import.meta.url);
    expect(existsSync(fileURLToPath(file))).toBe(true);
  });
});
