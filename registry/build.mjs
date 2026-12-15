// Validates the files in source/, packs the example addon, and writes files/ and index.json.
// Run from the repository root: node registry/build.mjs
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(join(root, "packages/core/package.json"));
const { zipSync } = require("fflate");
const viteRequire = createRequire(
  require.resolve("vite/package.json", { paths: [join(root, "apps/inn")] }),
);
const esbuild = await import(pathToFileURL(viteRequire.resolve("esbuild")).href);

const files = join(here, "files");
rmSync(files, { recursive: true, force: true });
mkdirSync(files, { recursive: true });
const items = [];
const fail = (message) => {
  console.error(`registry: ${message}`);
  process.exit(1);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const string = (value, name, max) =>
  typeof value === "string" && value.trim() && value.length <= max
    ? value
    : fail(`${name} is missing or too long`);

const THUMB_EXTS = ["jpg", "jpeg", "png", "webp"];
const findThumbnail = (id) => {
  for (const ext of THUMB_EXTS) {
    const src = join(here, "source/thumbnails", `${id}.${ext}`);
    if (existsSync(src)) {
      const bytes = readFileSync(src);
      const out = `files/thumbnails/${id}.${ext}`;
      mkdirSync(join(here, "files/thumbnails"), { recursive: true });
      writeFileSync(join(here, out), bytes);
      return { thumbnail: out, thumbnailSha256: sha256(bytes) };
    }
  }
  return {};
};

const add = (item, bytes, folder, ext) => {
  const file = `files/${folder}/${item.id}.${ext}`;
  mkdirSync(join(here, "files", folder), { recursive: true });
  writeFileSync(join(here, file), bytes);
  items.push({
    ...item,
    file,
    sha256: sha256(bytes),
    size: bytes.length,
    ...findThumbnail(item.id),
  });
};
const meta = (id, kind, name, summary, tags, version = "1.0.0") => ({
  id,
  kind,
  name,
  author: "THE LAZY INN",
  summary,
  tags,
  version,
  license: "CC0-1.0",
});

for (const name of readdirSync(join(here, "source/characters")).sort()) {
  const bytes = readFileSync(join(here, "source/characters", name));
  const card = JSON.parse(bytes);
  if (card.spec !== "chara_card_v2" || typeof card.data !== "object")
    fail(`${name} is not a v2 card`);
  const { data } = card;
  string(data.name, `${name} name`, 80);
  string(data.first_mes, `${name} first_mes`, 5000);
  add(
    meta(
      name.replace(/\.json$/, ""),
      "character",
      data.name,
      data.description
        .split(/(?<=\.) /)
        .slice(0, 2)
        .join(" "),
      data.tags,
    ),
    bytes,
    "characters",
    "json",
  );
}
for (const name of readdirSync(join(here, "source/themes")).sort()) {
  const bytes = readFileSync(join(here, "source/themes", name));
  const theme = JSON.parse(bytes);
  if (theme.schemaVersion !== "lazyinn-theme/v1") fail(`${name} is not a theme`);
  add(
    meta(name.replace(/\.json$/, ""), "theme", theme.name, theme.description, ["theme", "colours"]),
    bytes,
    "themes",
    "json",
  );
}
if (existsSync(join(here, "source/presets"))) {
  for (const name of readdirSync(join(here, "source/presets")).sort()) {
    const bytes = readFileSync(join(here, "source/presets", name));
    const preset = JSON.parse(bytes);
    if (preset.schemaVersion !== "lazyinn-preset/v1") fail(`${name} is not a preset`);
    add(
      meta(
        name.replace(/\.json$/, ""),
        "preset",
        preset.name,
        preset.description ?? "",
        Array.isArray(preset.tags) ? preset.tags : ["preset"],
        preset.version ?? "1.0.0",
      ),
      bytes,
      "presets",
      "json",
    );
  }
}

// The example addon: bundled with esbuild, then zipped with fixed dates so the hash stays the same.
const dice = join(root, "packages/sdk/examples/dice");
const built = await esbuild.build({
  entryPoints: [join(dice, "main.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  conditions: ["@thelazyinn/source"],
  write: false,
  logLevel: "warning",
});
const manifest = JSON.parse(readFileSync(join(dice, "manifest.json"), "utf8"));
const zip = zipSync(
  {
    "manifest.json": [
      new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
      { mtime: new Date("2026-01-01") },
    ],
    "main.js": [built.outputFiles[0].contents, { mtime: new Date("2026-01-01") }],
  },
  { level: 9 },
);
add(
  {
    ...meta(
      manifest.id,
      "addon",
      manifest.name,
      manifest.description,
      ["example", "dice", "commands"],
      manifest.version,
    ),
    author: "Example author",
  },
  zip,
  "addons",
  "zip",
);

for (const item of items) {
  string(item.name, "name", 80);
  string(item.summary, `${item.id} summary`, 300);
}
writeFileSync(
  join(here, "index.json"),
  `${JSON.stringify({ schemaVersion: "lazyinn-registry/v1", updatedAt: new Date().toISOString().slice(0, 10), items }, null, 2)}\n`,
);
console.log(`registry: ${items.length} items written`);
