# AGENTS.md — `@thelazyinn/node-host`

Package-specific rules for `packages/node-host`.

## Hard Rules
- **Node only:** This package runs in the Electron main process, the database helper and tests. Never import it from `packages/core/src`, `apps/inn/src` or any addon.
- **Logic lives in `@thelazyinn/platform`:** Database rules, vault format and address checks are shared with the web and must stay there. This package only connects them to Node.
- **No secrets out:** Nothing here returns a saved key to a caller that a window can reach. `readKey` is used only inside the request functions.
- **Real files in tests:** Tests use temporary folders and local servers, never the network.
