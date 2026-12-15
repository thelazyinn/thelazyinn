# AGENTS.md — `@thelazyinn/addon-lorebooks`

Package-specific rules for `packages/addons/lorebooks`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` in `src/` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, React, or relative paths outside this package). It runs in a sandboxed worker: no DOM, no network.
- **No AI in the scan:** `prompt.inject` may not use `ai` or `net` and has 2 seconds. Scanning is plain string matching.
- **Patterns run here only:** Entry patterns (`useRegex`) are compiled and run in this addon's worker and nowhere else. A bad or over-long pattern is skipped, never thrown. Keep the length and text limits in `scan.ts`.
- **KV-cache hygiene:** Entries change per turn, so they go in `beforeHistory` or `inHistory`, never `staticPrefix`.
- **Rules fields:** Read entry rules only through `rulesOf` in `scan.ts` (`secondaryKeys`, `selective`, `caseSensitive`, `constant`, `position`, `useRegex`, `depth`). Unknown fields are ignored.
- **Permissions:** `story.read`, `prompt`, `library.read`. Keep `manifest.json` in step with the code (`worksIn: ["story"]`).
- **Build:** `pnpm build` makes `dist/main.js` (one file, no imports) and `dist/manifest.json`.
