# AGENTS.md — `@thelazyinn/platform`

Package-specific rules for `packages/platform`.

## Hard Rules
- **Ready-made plugins on Android:** `src/capacitor/` only adapts Capacitor plugins to the bridge. Look for a plugin before writing Java. `InnRequest` (in `apps/inn/android`) is our own, because no ready-made one sends WebDAV's methods.
- **Secret isolation invariant:** Don't expose `getSecret()` or any API returning raw API keys through `PlatformBridge`. `streamFetch({ connectionId })` adds the key inside the device layer: in the main process on desktop, in `page-bridge.ts` on Android and the web.
- **The sync code never leaves the device layer on desktop.** The app asks for `sync.wrap(passphrase)` (the code as it is kept in storage, locked if there is a password), `sync.joinWrapped(bytes, passphrase)` and `sync.checkWrapped`; apart from `sync.wrap(null)`, which writes the file a sync without a password keeps in storage, there is no call that returns or takes the plain code except on the node host (`showCode`, `join`), which tests use. The keys made from it stay behind `sync.seal`, `open` (which refuses `secret/` paths) and `fileName`, and synced keys are sealed and opened only by `sealSecret` and `openSecret`. Moving to a new code (removing a device) is `stageRotation` (new code kept aside, returns it locked), `hasRotation`, `commitRotation` and `cancelRotation`, so a removal cut short can be finished.
- **Keys and addon secrets that sync never leave in the clear:** `sync.sealSecret` and `openSecret` read from and write to the vault inside the device layer, so the page only holds sealed text. Storage logins (S3, OAuth) are never sealed.
- **No OS Keychain/Keystore dependency:** Native secret vaults use an AES-256-GCM encrypted file in native app-data storage (with optional user passphrase) to avoid cross-platform Keychain/Keystore popup friction.
- **Thin adapter discipline:** Keep domain logic (prompt assembly, chat trees, card parsing) out of this package — `@thelazyinn/platform` provides only storage, blob, vault, file, and HTTP streaming primitives.
- **Desktop code split:** Anything that needs Node runs in the Electron main process or its database helper, through `@thelazyinn/node-host`. `src/` here stays free of `node:*` imports; the boundary check enforces it.
- **Keep Web working:** Every new bridge primitive must have a working Web adapter implementation alongside Electron and Capacitor so static Web builds and Vitest suites stay green.
