# AGENTS.md — `@thelazyinn/sdk`

Package-specific rules for `packages/sdk`.

## Ownership
- Public TypeScript contracts, manifest types, preset schema types (`lazyinn-preset/v1`), and helper utilities consumed by both bundled and external addons.
- Published publicly to npm as `@thelazyinn/sdk` under the **MIT License**.

## Hard Rules
- **Zero runtime dependencies:** `package.json` MUST NOT declare runtime `dependencies`. `react` (`^19.0.0`) is declared solely as an optional `peerDependency` and imported strictly as `import type`.
- **License purity:** `package.json` `license` and `LICENSE` MUST remain **MIT**.
- **Zero internal/native imports:** NEVER import `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, `electron`, or `@capacitor/*`.
- **No secret-reading surface:** NEVER add any API that exposes raw user API keys or vault decryption to addons. Addons interact with models exclusively through safe `inn.ai` calls.
- **Semver discipline:** Treat exported types and manifest schemas as public API; avoid silent breaking changes once `1.0.0` is published.
- **Browser/WebView safe:** Everything exported here must work identically in browsers, the Electron window, and the Android WebView.
