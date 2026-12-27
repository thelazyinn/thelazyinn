import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkBoundaries } from "../check-boundaries.mjs";

const SCRIPT = fileURLToPath(new URL("../check-boundaries.mjs", import.meta.url));
const SDK_PKG = { name: "@thelazyinn/sdk", license: "MIT" };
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
  const errors = checkBoundaries(root);
  return {
    status: errors.length === 0 ? 0 : 1,
    output: errors.length === 0 ? "" : `Boundary check failed:\n${errors.join("\n")}`,
  };
}

function checkCli() {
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
  write("packages/sdk/src/index.ts", "export const version = 1;\n");
  write("packages/addons/demo/package.json", ADDON_PKG);
  write(
    "packages/addons/demo/src/index.ts",
    'import { defineAddon } from "@thelazyinn/sdk";\nimport "./local.js";\n',
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("check-boundaries", () => {
  it("accepts a compliant workspace", () => {
    expect(check()).toMatchObject({ status: 0 });
  });

  it("exits with CLI status codes and diagnostics when invoked directly", () => {
    expect(checkCli()).toMatchObject({
      status: 0,
      output: expect.stringContaining("Boundary check passed:"),
    });
    write("packages/sdk/src/bad.ts", 'import { z } from "zod";');
    const failed = checkCli();
    expect(failed.status).toBe(1);
    expect(failed.output).toContain("Boundary check failed:");
    expect(failed.output).toContain('"zod"');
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

    it.each(["react", "zod"])("rejects the peer dependency %s", (dep) => {
      write("packages/sdk/package.json", { ...SDK_PKG, peerDependencies: { [dep]: "^1.0.0" } });
      expectRejected("packages/sdk", `"${dep}"`);
    });

    it("rejects React as a development dependency", () => {
      write("packages/sdk/package.json", { ...SDK_PKG, devDependencies: { react: "^19.0.0" } });
      expectRejected("packages/sdk", "React is not allowed");
    });

    it.each([
      ["an outside package", 'import { z } from "zod";', '"zod"'],
      ["an outside type", 'import type { z } from "zod";', '"zod"'],
      ["an inline import type", 'export type Z = import("zod").ZodType;', '"zod"'],
      ["a react import", 'import { useState } from "react";', '"react"'],
      ["a react type import", 'import type { ComponentType } from "react";', '"react"'],
      ["a react re-export", 'export { useState } from "react";', '"react"'],
      ["a Node built-in", 'import fs from "node:fs";', '"node:fs"'],
      ["a relative escape", 'export * from "../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/sdk/src/bad.ts", source);
      expectRejected("packages/sdk/src/bad.ts", fragment);
    });
  });

  describe("SDK examples", () => {
    it("may import the SDK by name", () => {
      write("packages/sdk/examples/ok/main.ts", 'import { defineAddon } from "@thelazyinn/sdk";\n');
      expect(check()).toMatchObject({ status: 0 });
    });

    it.each([
      ["another package", 'import "lodash";', '"lodash"'],
      ["react", 'import { useState } from "react";', '"react"'],
      ["a relative escape", 'import "../../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/sdk/examples/bad/main.ts", source);
      expectRejected("packages/sdk/examples/bad/main.ts", fragment);
    });
  });

  describe("knapsync", () => {
    beforeEach(() => {
      write("packages/knapsync/README.md", "# Demo");
      write("packages/knapsync/AGENTS.md", "# Demo");
      write("packages/knapsync/package.json", { name: "knapsync" });
    });

    it("accepts fflate, and Node in its tests", () => {
      write("packages/knapsync/package.json", { dependencies: { fflate: "0.8.4" } });
      write("packages/knapsync/src/index.ts", 'import "fflate";\n');
      write("packages/knapsync/tests/index.test.ts", 'import "node:assert";\n');
      expect(check()).toMatchObject({ status: 0 });
    });

    it("says how to fetch an empty submodule", () => {
      rmSync(join(root, "packages/knapsync"), { recursive: true });
      mkdirSync(join(root, "packages/knapsync"));
      expectRejected("git submodule update --init");
    });

    it("rejects another dependency", () => {
      write("packages/knapsync/package.json", { dependencies: { zod: "^4.0.0" } });
      expectRejected("packages/knapsync", '"zod"');
    });

    it.each([
      ["an app package", 'import "@thelazyinn/core";', '"@thelazyinn/core"'],
      ["a Node built-in", 'import "node:fs";', '"node:fs"'],
      ["a relative escape", 'import "../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/knapsync/src/bad.ts", source);
      expectRejected("packages/knapsync/src/bad.ts", fragment);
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

    it.each(["dependencies", "peerDependencies", "devDependencies"])(
      "rejects react in %s",
      (field) => {
        write("packages/addons/demo/package.json", {
          ...ADDON_PKG,
          [field]: { react: "^19.0.0" },
        });
        expectRejected("packages/addons/demo", '"react"');
      },
    );

    it.each([
      ["a static import", 'import _ from "lodash";', '"lodash"'],
      ["a side-effect import", 'import "lodash";', '"lodash"'],
      ["a re-export", 'export * from "lodash";', '"lodash"'],
      ["a dynamic import", 'const load = () => import("lodash");', '"lodash"'],
      ["a require call", 'const _ = require("lodash");', '"lodash"'],
      ["a react import", 'import { useState } from "react";', '"react"'],
      ["a Core import", 'import { x } from "@thelazyinn/core";', '"@thelazyinn/core"'],
      ["a Node built-in without the prefix", 'import fs from "fs";', '"fs"'],
      ["a relative escape", 'import "../../../core/src/index.js";', "escapes"],
    ])("rejects %s", (_label, source, fragment) => {
      write("packages/addons/demo/src/bad.ts", source);
      expectRejected("packages/addons/demo/src/bad.ts", fragment);
    });
  });
});
