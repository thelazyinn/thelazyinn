import { strFromU8, type Unzipped, unzipSync } from "fflate";
import { EngineError } from "../engine/errors.js";
import { type Manifest, readManifest } from "./manifest.js";

export type FrameBundle = { js: string; css: string; wasm: boolean };

export type AddonPackage = {
  manifest: Manifest;
  main: string;
  chatCss?: string;
  /** Declared frames by frame id. */
  frames: ReadonlyMap<string, FrameBundle>;
  /** Paths as in the package, such as `assets/map.png`. */
  assets: ReadonlyMap<string, Uint8Array>;
};

const MB = 1024 ** 2;
const SAFE_FILE = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;
const ASSET_PATH = /^assets\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;
const ASSET_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  wasm: "application/wasm",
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
        if (file.name.endsWith("/") && SAFE_FILE.test(`${file.name}x`)) return false;
        total += file.originalSize;
        count += 1;
        if (!SAFE_FILE.test(file.name) || file.name.includes("..")) {
          refused ??= `It has a file that isn't allowed: ${file.name}`;
        } else if (total > 20 * MB || count > 500) {
          refused ??= "It holds too much";
        }
        return !refused;
      },
    });
  } catch {
    throw bad("The file isn't an addon");
  }
  if (refused) throw bad(`The addon can't be used. ${refused}`);
  const manifestFile = files["manifest.json"];
  const main = files["main.js"];
  if (!manifestFile || !main) {
    throw bad("The file isn't an addon: manifest.json or main.js is missing");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(manifestFile));
  } catch {
    throw bad("The addon's manifest can't be read");
  }
  const manifest = readManifest(raw);

  const declared = new Set<string>(["manifest.json", "main.js"]);
  if (manifest.chatCss) declared.add(manifest.chatCss);
  for (const font of manifest.fonts) declared.add(font.file);
  for (const frame of manifest.frames) {
    declared.add(frame.file);
    if (frame.css) declared.add(frame.css);
  }

  for (const path of Object.keys(files)) {
    if (!declared.has(path) && !ASSET_PATH.test(path)) {
      throw bad(`The addon can't be used. It has a file that isn't allowed: ${path}`);
    }
  }

  let chatCss: string | undefined;
  if (manifest.chatCss) {
    const cssBytes = files[manifest.chatCss];
    if (!cssBytes) throw bad(`The addon is missing its chatCss file: ${manifest.chatCss}`);
    chatCss = strFromU8(cssBytes);
  }

  for (const font of manifest.fonts) {
    if (!files[font.file]) throw bad(`The addon is missing its font file: ${font.file}`);
  }

  const frames = new Map<string, FrameBundle>();
  for (const frame of manifest.frames) {
    const jsBytes = files[frame.file];
    if (!jsBytes) throw bad(`The addon is missing its frame file: ${frame.file}`);
    let css = "";
    if (frame.css) {
      const cssBytes = files[frame.css];
      if (!cssBytes) throw bad(`The addon is missing its frame css file: ${frame.css}`);
      css = strFromU8(cssBytes);
    }
    frames.set(frame.id, { js: strFromU8(jsBytes), css, wasm: Boolean(frame.wasm) });
  }

  const assets = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(files)) {
    if (ASSET_PATH.test(path) || manifest.fonts.some((font) => font.file === path)) {
      assets.set(path, data);
    }
  }

  return {
    manifest,
    main: strFromU8(main),
    ...(chatCss !== undefined && { chatCss }),
    frames,
    assets,
  };
}

export function assetBlob(pkg: AddonPackage, path: string): Blob {
  const bytes = pkg.assets.get(path);
  if (!bytes) throw new EngineError("NOT_FOUND", `The addon has no file ${path}`);
  const type = ASSET_TYPES[path.split(".").at(-1)?.toLowerCase() ?? ""];
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: type ?? "application/octet-stream" });
}
