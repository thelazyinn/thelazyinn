---
title: Packaging, testing, and sharing
description: Exact zip package structure, size limits, local testing, and how to share addons for SDK 0.3.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.3.0`

## Package layout (`.zip`)

An addon package is a standard `.zip` archive whose entries sit at the root of the zip (not nested inside an extra top-level directory):

```text
my-addon.zip
├── manifest.json       # Required
├── main.js             # Required (single bundled ES module)
├── chat.css            # Optional (only if declared in manifest.chatCss)
├── stage.js            # Optional (only if declared in manifest.frames)
├── stage.css           # Optional (only if declared in manifest.frames[].css)
└── assets/             # Optional static files
    ├── icon.png
    ├── dice.woff2
    └── chime.wav
```

### Enforced validation rules

Every rule below is checked by `readPackage()` before installation:

- **Maximum archive size:** `5 MB` compressed
- **Maximum extracted size:** `20 MB` uncompressed
- **Maximum file count:** `500` files
- **Allowed paths:** only `manifest.json`, `main.js`, files explicitly referenced in `manifest.chatCss`, `manifest.fonts[].file`, and `manifest.frames[]` (`file`/`css`), plus files under `assets/`. Any undeclared file or `..` path is rejected.
- **Allowed asset extensions under `assets/`:** `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.woff2`, `.woff`, `.ttf`, `.otf`, `.mp3`, `.ogg`, `.wav`, `.wasm`, `.json`, `.txt`.
- **Icons (`manifest.icon`):** one of `lucide:<icon-name>`, `emoji:<glyph>`, or `asset:assets/<path>`.

## Bundling `main.js` and frame scripts

Because addons run in an isolated sandbox with no package manager, bundle `@thelazyinn/sdk` and any browser-safe libraries into each entry file as an ES module:

```bash
# Main worker entry
npx esbuild src/main.ts --bundle --format=esm --target=es2022 --outfile=dist/main.js

# Optional frame entry (if declared in manifest.frames)
npx esbuild src/stage.ts --bundle --format=esm --target=es2022 --outfile=dist/stage.js
```

:::tip[Keep it browser-safe]
Do not bundle Node-only packages (`fs`, `path`, `http`, etc.). Your addon runs identically across web browsers, Electron desktop, and Android WebView.
:::

## Testing locally

1. Build your `.zip` archive.
2. Open The Lazy Inn (web at [web.thelazyinn.app](https://web.thelazyinn.app), desktop, or Android).
3. Go to **Addons → Install from file** and select your `.zip`.
4. Re-installing the same `id` with a newer `version` upgrades the addon in place (and pauses for re-approval only if you added permissions, hosts, frames, or changed tool descriptions).
5. Use **Prompt Inspector** inside a story to verify any `inn.prompt.inject`, `inn.change.prompt`, or `inn.preset.extend` output (it labels parts as `Added by`, `Edited by`, or `Removed by add-ons`).

:::note[About the examples in this repository]
The two minimal examples in [`packages/sdk/examples`](https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk/examples) (`dice` and `mood-card`) are checked for TypeScript/lint validity in the monorepo, and `com.example.dice.zip` is packaged into the starter Discover registry. CI does **not** currently build standalone release zips for every example folder automatically—bundle them locally with the commands above to test changes.
:::

## Sharing and publishing

### Today: share via GitHub or direct `.zip`

Users can install your addon directly in **Addons → Install from link** (pointing to a GitHub release `.zip` URL) or **Install from file**:

1. Host your source in a public GitHub repository (if you started from [`thelazyinn/addon-template`](https://github.com/thelazyinn/addon-template), pushing a `v*` tag builds and publishes the release automatically).
2. Attach your built `<addon-id>.zip` to a GitHub Release.
3. Share the release download URL—anyone can paste it straight into The Lazy Inn.

### Coming later: the community addons hub

A browsable web hub for community addons is planned for the website, but it is **not built yet**. Until it launches, GitHub Releases and direct `.zip` files are the supported way to distribute addons.
