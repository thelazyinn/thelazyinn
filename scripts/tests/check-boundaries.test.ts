import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../check-boundaries.mjs", import.meta.url));
const SDK_PKG = {
  name: "@thelazyinn/sdk",
  license: "MIT",
  peerDependencies: { react: "^19.0.0" },
  peerDependenciesMeta: { react: { optional: true } },
};
const ADDON_PKG = {
  name: "@thelazyinn/addon-demo",
  dependencies: { "@thelazyinn/sdk": "workspace:*" },
};

let root: string;

function write(path: string, content: string | object) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
}

function check() {
  const result = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

function expectRejected(...fragments: string[]) {
  const { status, output } = check();
  expect(output).toContain("Boundary check failed:");
  for (const fragment of fragments) expect(output).toContain(fragment);
  expect(status).toBe(1);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "check-boundaries-"));
  for (const dir of ["packages/sdk", "packages/addons/demo"]) {
    write(`${dir}/README.md`, "# Demo");
    write(`${dir}/AGENTS.md`, "# Demo");
  }
  write("packages/sdk/LICENSE", "MIT License");
  write("packages/sdk/package.json", SDK_PKG);
  write("packages/sdk/src/index.ts", 'import type { ComponentType } from "react";\n');
  write("packages/addons/demo/package.json", ADDON_PKG);
  write(
    "packages/addons/demo/src/index.ts",
    'import { defineAddon } from "@thelazyinn/sdk";\nimport { useState } from "react";\nimport "./local.js";\n',
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("check-boundaries", () => {
  it("accepts a compliant workspace", () => {
    expect(check()).toMatchObject({ status: 0 });
  });

  it("ignores import-like text in comments and strings", () => {
    const source = 'export const hint = `copied from "lodash"`; // moved from "zod"\n';
    write("packages/sdk/src/hint.ts", source);
    write("packages/addons/demo/src/hint.ts", source);
    expect(check()).toMatchObject({ status: 0 });
  });

  describe("SDK", () => {
    it.each(["dependencies", "optionalDependencies"])("rejects any %s", (field) => {
      write("packages/sdk/package.json", { ...SDK_PKG, [field]: { zod: "^4.0.0" } });
      expectRejected("packages/sdk", '"zod"');
    });

    it("rejects peer dependencies other than react", () => {
      write("packages/sdk/package.json", {
        ...SDK_PKG,
        peerDependencies: { react: "^19.0.0", zod: "^4.0.0" },
      });
      expectRejected("packages/sdk", '"zod"');
    });

    it("rejects a non-optional react peer dependency", () => {
      write("packages/sdk/package.json", { ...SDK_PKG, peerDependenciesMeta: {} });
      expectRejected("packages/sdk", "optional");
    });

    it.each([
      ["an outside package", 'import { z } from "zod";', '"zod"'],
      ["an outside type", 'import type { z } from "zod";', '"zod"'],
      ["an inline import type", 'export type Z = import("zod").ZodType;', '"zod"'],
      ["a runtime react import", 'import { useState } from "react";', '"react"'],
      ["a runtime react re-export", 'export { useState } from "react";', '"react"'],
      ["a Node built-in", 'import fs from "node:fs";', '"node:fs"'],
      ["a relative escape", 'export * from "../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/sdk/src/bad.ts", source);
      expectRejected("packages/sdk/src/bad.ts", fragment);
    });
  });

  describe("addons", () => {
    it.each(["dependencies", "peerDependencies", "optionalDependencies"])(
      "rejects outside packages in %s",
      (field) => {
        write("packages/addons/demo/package.json", { ...ADDON_PKG, [field]: { lodash: "^4.0.0" } });
        expectRejected("packages/addons/demo", '"lodash"');
      },
    );

    it("rejects bundling react instead of using the host copy", () => {
      write("packages/addons/demo/package.json", {
        ...ADDON_PKG,
        dependencies: { ...ADDON_PKG.dependencies, react: "^19.0.0" },
      });
      expectRejected("packages/addons/demo", '"react"');
    });

    it.each([
      ["a static import", 'import _ from "lodash";', '"lodash"'],
      ["a side-effect import", 'import "lodash";', '"lodash"'],
      ["a re-export", 'export * from "lodash";', '"lodash"'],
      ["a dynamic import", 'const load = () => import("lodash");', '"lodash"'],
      ["a require call", 'const _ = require("lodash");', '"lodash"'],
      ["a Core import", 'import { x } from "@thelazyinn/core";', '"@thelazyinn/core"'],
      ["a Node built-in without the prefix", 'import fs from "fs";', '"fs"'],
      ["a relative escape", 'import "../../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/addons/demo/src/bad.ts", source);
      expectRejected("packages/addons/demo/src/bad.ts", fragment);
    });
  });
});
