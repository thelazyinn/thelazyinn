# `@thelazyinn/platform`

The device layer of THE LAZY INN. `PlatformBridge` (in `src/types.ts`) is the one contract the engine uses, and this package holds what the three targets share plus the parts that run in a window.

| Entry | Runs in | What it is |
| :--- | :--- | :--- |
| `@thelazyinn/platform` | anywhere | Types, errors, address rules, the key vault and the database host logic |
| `@thelazyinn/platform/web` | browser | SQLite in a worker over OPFS, one window at a time, OPFS files, the vault in OPFS with a key that can't leave the browser |
| `@thelazyinn/platform/web/db-worker` | browser worker | The worker side of the web database |
| `@thelazyinn/platform/electron` | desktop window | Sends every request to the Electron main process by name |
| `@thelazyinn/platform/capacitor` | Android and iPhone web view | Adapts ready-made Capacitor plugins for SQLite, files, streaming and notifications to the bridge |

The Node side of the desktop app (database helper, files, vault, requests) is in `@thelazyinn/node-host`.

## Rules the bridge keeps

- Keys go into the vault once and never come back out through the bridge. `streamFetch({ connectionId })` adds the key only for the origin it was saved for, and a redirect stops the request.
- `sync` holds the sync code and encrypts with the keys made from it. `sync.relay()` is the relay address the code ends with, which the page needs to connect. `sync.sealSecret()` and `openSecret()` carry a saved key or addon secret between devices as text sealed with the sync key.
- `storageFetch` is for sync storage: PUT, DELETE and WebDAV's methods, with the saved password or S3 signature added by the device layer, only for the address it was saved for. On phones it uses the app's own `InnRequest` plugin.
- Plain `http` works only for this computer and the home network.
- `query` can't write. `batch` runs everything or nothing.
- Migrations and restores run on a work copy, which replaces the database only after every link and the search index check out. The old database stays as a safety copy for 7 days.

The full design is in `.lazyinn-dev/docs/platform-bridge.md`.
