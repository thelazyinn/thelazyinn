# The Lazy Inn registry

A small, hand-picked shelf of characters, themes and addons that the app's Discover screen shows. It is plain files: `index.json` lists everything, and each item is a file next to it with its SHA-256 hash. The app only uses bytes whose hash matches.

Read [docs/content-policy.md](../docs/content-policy.md) first: it says what can be shared here.

## Submitting

1. Open a pull request that adds your file under `registry/source/`:
   - characters: `source/characters/<name>.json` (a character card, spec v2 or v3)
   - themes: `source/themes/<name>.json` (`lazyinn-theme/v1`)
   - addons: open an issue first; addons are reviewed by reading their code.
2. Say who made it, what licence it has, and confirm that you made it or have the right to share it.
3. Run `node registry/build.mjs` from the repository root. It checks the files, packs the example addon, and rewrites `index.json` and `files/`. Commit the result.

Nothing is uploaded or collected: the app fetches these files straight from this repository, and Discover works only while you are online.

## Format (`lazyinn-registry/v1`)

```json
{
  "schemaVersion": "lazyinn-registry/v1",
  "updatedAt": "2026-12-13",
  "items": [
    {
      "id": "marta-the-innkeeper",
      "kind": "character",
      "name": "Marta the Innkeeper",
      "author": "THE LAZY INN",
      "summary": "One or two plain sentences.",
      "tags": ["cozy"],
      "version": "1.0.0",
      "license": "CC0-1.0",
      "file": "files/characters/marta-the-innkeeper.json",
      "sha256": "…",
      "size": 1156,
      "thumbnail": "files/thumbs/marta.png",
      "thumbnailSha256": "…"
    }
  ]
}
```

`kind` is `character`, `preset`, `theme`, `lorebook` or `addon`. `file` and `thumbnail` are relative paths. For an addon, `id` must be the id in its manifest.
