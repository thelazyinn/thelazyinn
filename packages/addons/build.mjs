import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run from an addon's folder: bundles src/index.ts and manifest.json into dist/.
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function findEsbuild() {
  try {
    return require.resolve("esbuild");
  } catch {
    const vite = require.resolve("vite/package.json", { paths: [join(here, "../../apps/inn")] });
    return createRequire(vite).resolve("esbuild");
  }
}

const esbuild = await import(pathToFileURL(findEsbuild()).href);

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
await esbuild.build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/main.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  conditions: ["@thelazyinn/source"],
  logLevel: "warning",
});
copyFileSync("manifest.json", "dist/manifest.json");
