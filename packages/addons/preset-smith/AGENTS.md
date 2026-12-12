# AGENTS.md — `@thelazyinn/addon-preset-smith`

Package-specific rules for `packages/addons/preset-smith`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, or relative paths outside this package).
- **Schema-validated output:** Never save a converted preset without validating it through the `lazyinn-preset/v1` schema validator first.
- **Keep Core clean:** Legacy SillyTavern preset conversion logic, skill instructions, and helper prompts live strictly in this addon — never leak ST parsing heuristics back into `@thelazyinn/core`.
