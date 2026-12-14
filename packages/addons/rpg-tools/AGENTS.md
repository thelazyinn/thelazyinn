# AGENTS.md — `@thelazyinn/addon-rpg-tools`

Package-specific rules for `packages/addons/rpg-tools`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` in `src/` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, React, or relative paths outside this package). It runs in a sandboxed worker: no DOM, no network.
- **Tool calls only:** Never scrape XML/pseudo-tags (`<status>`, `<dice>`) out of model prose. Rolls and state changes happen through the typed tools, the `/roll` and `/track` commands, or the panel.
- **Branch-anchored state:** Always keep trackers in `story.state` (`stateVersion: 2`, migrating v1 via `inn.state.onUpgrade`) so swipes, undo and branches roll them back, and keep shared `hp` (`inn.shared.set` / `allowChanges`) synced with it. Read state through `parseTrackers`, which drops anything with the wrong shape.
- **Fair dice:** Randomness comes from `crypto.getRandomValues` with rejection sampling. Keep the limits in `dice.ts`.
- **Permissions:** Only `prompt`. `/roll` and `/track` need none. Keep the tools listed in `manifest.json` in step with `src/index.ts`.
- **Build:** `pnpm build` makes `dist/main.js` (one file, no imports) and `dist/manifest.json`.
