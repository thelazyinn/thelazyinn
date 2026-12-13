# `@thelazyinn/node-host`

The Node side of THE LAZY INN's device layer. The Electron main process and its database helper use it, and so do tests, through `createNodePlatform(dataDir)`, which runs the whole bridge in one process.

- `createNodeDbHost(dir)`: SQLite through Node's built-in `node:sqlite`, with work copies, safety copies and checks from `@thelazyinn/platform`.
- `nodeFileStore(dir)`: files stored under their SHA-256 hash.
- `nodeVault(dir)`: the encrypted key file, readable only by the owner.
- `nodeStreamFetch` and `nodeAddonFetch`: requests that check the address they actually connect to, add saved keys only for their own origin and never follow a redirect with a key.
