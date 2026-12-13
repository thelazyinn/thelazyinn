# AGENTS.md — `@thelazyinn/addon-preset-smith`

Package-specific rules for `packages/addons/preset-smith`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` in `src/` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, React, or relative paths outside this package). It runs in a sandboxed worker: no DOM, no network.
- **Validate before saving:** Never call `inn.presets.save` on anything that did not pass `inn.presets.validate` in this session. The panel hides Save while there are issues.
- **Never drop silently:** Anything the conversion removes or can't carry over (macros, markers, prompts) gets a `Note` the user sees.
- **AI is optional and honest:** "Tidy up with AI" uses `ai:main`, says in the panel that it can cost money, retries at most twice with the validator's errors, and keeps the deterministic conversion when it fails.
- **Keep Core clean:** SillyTavern parsing heuristics live in `src/convert.ts` only, never in `@thelazyinn/core`.
- **Permissions:** `ai:main` only. Saving without `presets:write` makes the app ask the user to keep the preset.
- **Build:** `pnpm build` makes `dist/main.js` (one file, no imports) and `dist/manifest.json`.
