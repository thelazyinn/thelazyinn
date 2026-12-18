# AGENTS.md — `@thelazyinn/platform`

Package-specific rules for `packages/platform`.

## Hard Rules
- **Ready-made plugins on Android:** `src/capacitor/` only adapts Capacitor plugins to the bridge. Look for a plugin before writing Java. `InnRequest` (in `apps/inn/android`) is our own, because no ready-made one sends WebDAV's methods.
- **Secret isolation invariant:** NEVER expose `getSecret()` or any API returning raw API keys through `PlatformBridge`. `streamFetch({ connectionId })` adds the key inside the device layer: in the main process on desktop, in `page-bridge.ts` on Android and the web.
- **The sync code is the one exception:** `sync.showCode()` returns it, because the user types it on another device. The keys made from it stay in the device layer, behind `sync.seal`, `open` and `fileName`.
- **No OS Keychain/Keystore dependency:** Native secret vaults use an AES-256-GCM encrypted file in native app-data storage (with optional user passphrase) to avoid cross-platform Keychain/Keystore popup friction.
- **Thin adapter discipline:** Keep domain logic (prompt assembly, chat trees, card parsing) out of this package — `@thelazyinn/platform` provides only storage, blob, vault, file, and HTTP streaming primitives.
- **Desktop code split:** Anything that needs Node runs in the Electron main process or its database helper, through `@thelazyinn/node-host`. `src/` here stays free of `node:*` imports; the boundary check enforces it.
- **Keep Web working:** Every new bridge primitive must have a working Web adapter implementation alongside Electron and Capacitor so static Web builds and Vitest suites stay green.
