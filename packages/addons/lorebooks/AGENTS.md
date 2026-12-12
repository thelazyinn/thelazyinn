# AGENTS.md — `@thelazyinn/addon-lorebooks`

Package-specific rules for `packages/addons/lorebooks`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, or relative paths outside this package).
- **Zero-LLM `preTurn`:** Keyword/context scanning must be fast and deterministic (<5ms) without making extra LLM calls during `preTurn`.
- **KV-cache hygiene:** Inject dynamic lorebook entries into tail/depth anchors (`beforeHistory` / `inHistory@depth`) rather than mutating `staticPrefix` on every turn.
