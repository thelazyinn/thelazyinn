import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run from an addon's folder: bundles src/index.ts, and src/frames/<id>.ts for each frame in the
// manifest, into dist/. An addon that doesn't come with the app also gets a zip to install.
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
const manifestText = readFileSync("manifest.json", "utf8");
const manifest = JSON.parse(manifestText);

const bundle = async (entry) => {
  const { outputFiles } = await esbuild.build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    conditions: ["@thelazyinn/source"],
    logLevel: "warning",
  });
  return outputFiles[0].contents;
};

const files = {
  "manifest.json": new TextEncoder().encode(manifestText),
  "main.js": await bundle("src/index.ts"),
};
for (const { id, file, css } of manifest.frames ?? []) {
  files[file] = await bundle(`src/frames/${id}.ts`);
  if (css && existsSync(`src/frames/${id}.css`)) files[css] = readFileSync(`src/frames/${id}.css`);
}

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
for (const [name, bytes] of Object.entries(files)) writeFileSync(join("dist", name), bytes);

if (!manifest.id.startsWith("thelazyinn.")) {
  const { zipSync } = createRequire(join(here, "../core/package.json"))("fflate");
  // A fixed date, so the same files always make the same zip.
  const zip = Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => [name, [bytes, { mtime: new Date(2026, 0, 1) }]]),
  );
  writeFileSync(join("dist", `${basename(process.cwd())}.zip`), zipSync(zip, { level: 9 }));
}
