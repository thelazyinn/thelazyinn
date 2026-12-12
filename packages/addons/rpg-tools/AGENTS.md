# AGENTS.md — `@thelazyinn/addon-rpg-tools`

Package-specific rules for `packages/addons/rpg-tools`.

## Hard Rules
- **SDK-only boundary:** Import ONLY from `@thelazyinn/sdk` (never `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, or relative paths outside this package).
- **Tool calls only:** Never scrape XML/pseudo-tags (`<status>`, `<dice>`) out of model prose. All rolls and state updates happen via typed `pi-agent-core` tools.
- **Branch-anchored state:** Always persist HP, stats, and inventory through `inn.state` anchored to the active turn node so swiping `< 1/3 >` rolls back state automatically.
