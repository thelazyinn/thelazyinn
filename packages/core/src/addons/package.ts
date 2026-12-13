import { strFromU8, type Unzipped, unzipSync } from "fflate";
import { EngineError } from "../engine/errors.js";
import { type Manifest, readManifest } from "./manifest.js";

export type AddonPackage = {
  manifest: Manifest;
  main: string;
  panel?: { js: string; css: string };
  /** Paths as in the package, such as `assets/map.png`. */
  assets: ReadonlyMap<string, Uint8Array>;
};

const MB = 1024 ** 2;
const ALLOWED =
  /^(manifest\.json|main\.js|panel\.js|panel\.css|assets\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*)$/;
const ASSET_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  woff2: "font/woff2",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  json: "application/json",
  txt: "text/plain",
};

const bad = (why: string) => new EngineError("INVALID_FILE", why);

export function readPackage(bytes: Uint8Array): AddonPackage {
  if (bytes.length > 5 * MB) throw bad("The addon is larger than 5 MB");
  let files: Unzipped;
  let refused: string | undefined;
  let total = 0;
  let count = 0;
  try {
    files = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith("/") && ALLOWED.test(`${file.name}x`)) return false;
        total += file.originalSize;
        count += 1;
        if (!ALLOWED.test(file.name)) refused ??= `It has a file that isn't allowed: ${file.name}`;
        else if (total > 20 * MB || count > 500) refused ??= "It holds too much";
        return !refused;
      },
    });
  } catch {
    throw bad("The file isn't an addon");
  }
  if (refused) throw bad(`The addon can't be used. ${refused}`);
  const manifestFile = files["manifest.json"];
  const main = files["main.js"];
  if (!manifestFile || !main)
    throw bad("The file isn't an addon: manifest.json or main.js is missing");
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(manifestFile));
  } catch {
    throw bad("The addon's manifest can't be read");
  }
  const manifest = readManifest(raw);
  const panel = files["panel.js"];
  if (Boolean(manifest.panel) !== Boolean(panel)) {
    throw bad("The addon's manifest and its panel don't match");
  }
  return {
    manifest,
    main: strFromU8(main),
    ...(panel && {
      panel: { js: strFromU8(panel), css: files["panel.css"] ? strFromU8(files["panel.css"]) : "" },
    }),
    assets: new Map(Object.entries(files).filter(([path]) => path.startsWith("assets/"))),
  };
}

export function assetBlob(pkg: AddonPackage, path: string): Blob {
  const bytes = pkg.assets.get(path);
  if (!bytes) throw new EngineError("NOT_FOUND", `The addon has no file ${path}`);
  const type = ASSET_TYPES[path.split(".").at(-1)?.toLowerCase() ?? ""];
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: type ?? "application/octet-stream" });
}
