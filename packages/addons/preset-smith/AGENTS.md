# AGENTS.md — `@thelazyinn/addon-preset-smith`

Package-specific rules for `packages/addons/preset-smith`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` in `src/` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, React, or relative paths outside this package). It runs in a sandboxed worker: no DOM, no network.
- **Validate before saving:** Never call `inn.library.presets.save` on anything that did not pass `inn.library.presets.validate` in this session. The page hides Save while there are issues.
- **Never drop silently:** Anything the conversion removes or can't carry over (macros, markers, prompts) gets a `Note` the user sees.
- **AI is optional and honest:** "Tidy up with AI" uses `ai`, says in the page that it can cost money, retries at most twice with the validator's errors, and keeps the deterministic conversion when it fails.
- **Keep Core clean:** SillyTavern parsing heuristics live in `src/convert.ts` only, never in `@thelazyinn/core`.
- **Permissions & placement:** `worksIn: ["page"]` and `permissions: ["ai"]` only (`inn.pages.add`). Saving new presets works without extra write permission.
- **Build:** `pnpm build` makes `dist/main.js` (one file, no imports) and `dist/manifest.json`.
