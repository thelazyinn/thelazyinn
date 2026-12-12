# AGENTS.md — `@thelazyinn/platform`

Package-specific rules for `packages/platform`.

## Hard Rules
- **Secret isolation invariant:** NEVER expose `getSecret()` or any API returning raw API keys to the WebView/renderer layer. Native bridges inject credentials inside `streamFetch({ connectionId })` directly on the native side.
- **No OS Keychain/Keystore dependency:** Native secret vaults use an AES-256-GCM encrypted file in native app-data storage (with optional user passphrase) to avoid cross-platform Keychain/Keystore popup friction.
- **Thin adapter discipline:** Keep domain logic (prompt assembly, chat trees, card parsing) out of this package — `@thelazyinn/platform` provides only storage, blob, vault, file, and HTTP streaming primitives.
- **Keep Web working:** Every new bridge primitive must have a working Web adapter implementation alongside Tauri and Capacitor so static Web builds and Vitest suites stay green.
