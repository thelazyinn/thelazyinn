# AGENTS.md — `@thelazyinn/sdk`

Package-specific rules for `packages/sdk`.

## Ownership
- Public TypeScript contracts: the `Inn` and `FrameApi` APIs, manifest types, `View` types, preset schema types (`lazyinn-preset/v1`), `InnSdkError`, `defineAddon` and `defineFrame`.
- Published publicly to npm as `@thelazyinn/sdk` under the **MIT License**.
- The design is locked in Decision #108 (`.lazyinn-dev/docs/addon-sdk-0.3/`).

## Hard Rules
- **Zero dependencies and zero peers:** `package.json` MUST NOT declare `dependencies`, `optionalDependencies` or `peerDependencies`. React is gone entirely: addons draw with `View` data, never components. `pnpm check:boundaries` enforces this.
- **License purity:** `package.json` `license` and `LICENSE` MUST remain **MIT**.
- **Zero internal/native imports:** NEVER import `@thelazyinn/core`, `@thelazyinn/platform`, `node:*`, `electron`, or `@capacitor/*`. Files in `src/` import only each other.
- **No secret-reading surface:** NEVER add any API that exposes raw user API keys or vault decryption to addons. Addons interact with models exclusively through safe `inn.ai` calls.
- **Data across the port:** everything an addon sends or receives must survive JSON (`JsonValue`). Functions stay in the addon.
- **Semver discipline:** Treat exported types and manifest schemas as public API. Until 1.0 a minor version may break addons; bump `SDK_API_VERSION` when it does. After 1.0, no silent breaking changes.
- **Browser/WebView safe:** Everything exported here must work identically in browsers, the Electron window, and the Android WebView.
- **Examples:** `examples/*` read like an outside author's code and may import `@thelazyinn/sdk` by name. Keep them tiny and covered by `tests/sdk.test.ts`.
