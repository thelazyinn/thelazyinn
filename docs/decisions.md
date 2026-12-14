# Technical decisions

The main choices behind The Lazy Inn, and why we made them. This list is public and covers engineering only. The design details live in [architecture.md](./architecture.md).

## Product shape

- **Local first.** The app runs on your device with no account and no server of ours. Stories and keys stay on the device. Why: nothing to host, nothing to leak, and it works offline.
- **One app, engine inside.** The story engine ships inside the app. There is no public client SDK for it. The only public developer kit is the addon SDK.
- **Bring your own model.** You add your own provider keys or a local model. We do not resell model access.

## Platforms

- **One web app on every device.** React, Vite and Tailwind. Desktop wraps it in Electron, Android wraps it in Capacitor, and the web build is an installable PWA. Why: one codebase, one set of screens.
- **The engine runs in the app's page on every device.** Addon frames need a page, and the same code then runs everywhere. If the page goes away, the device layer cancels its requests.
- **A device layer called `PlatformBridge`.** It is the only part that differs between devices: database, files, keys and network.
- **Electron for desktop.** It lets the engine be plain TypeScript on every device.
- **Capacitor with ready-made plugins on Android.** We avoid writing our own Java. Plugins handle the database, files, streaming and notifications.
- **First releases:** Android, web and desktop (macOS and Windows). Other platforms come later.

## Data

- **SQLite everywhere.** Electron's built-in `node:sqlite` runs in a helper process on desktop, the Capacitor SQLite plugin on Android, and SQLite in a worker on the web. Why: no extra database package on desktop, and a long write never freezes the window.
- **Branching stories.** Messages form a tree. Swiping to another reply rolls the story state back to that branch.
- **Database access is `query` plus atomic `batch`.** Every statement in a batch commits or none does. Why: a transaction held open across calls failed in testing.
- **Backup before any migration.** The app backs up the database first and restores it if the migration fails, because there is no server copy.
- **Restoring a backup replaces everything.** There is no merging in version one.
- **Delete means delete.** Deleted text is erased from the database files, not only hidden.

## Keys and safety

- **Keys are encrypted at rest** in an app-owned vault, with an optional passphrase. We do not use the operating system keychain, which differs on every platform.
- **A key is tied to one server.** It is only attached to requests for the address it was saved for.
- **Unencrypted `http` only on your own device and home network.** Internet addresses must use `https`.
- **Addons run sandboxed**, with a list of permissions the user approves.
- **Desktop window rules.** The window can only load the app itself. Web links open in your browser, and only `http` and `https` addresses are opened.

## Replies and long stories

- **Tool calls, not text scraping.** The engine changes story state through typed tool calls and never parses tags out of prose.
- **Your memory limit.** Stories are sent word for word up to a limit you choose. Near it, the app warns you and you decide what to do. Nothing is deleted.
- **Closing mid-reply.** The reply stops and what had arrived is kept. On desktop the app can keep running in the tray so a reply can finish. On Android a foreground service keeps a reply running while the app is in the background, and swiping the app away stops it.

## Desktop releases

- **Unsigned installers for now.** macOS (dmg and zip, Intel and Apple silicon) and Windows (installer). Your system will warn you about an unsigned app. Signing comes when there is a certificate.
- **Hardened Electron.** The app is packed into an archive, and Electron's run-as-Node, `NODE_OPTIONS` and inspector switches are turned off.
- **Updates are checked only when you ask.** The app asks GitHub for the release list, shows the newer version if there is one, and opens its page in your browser. It never downloads or installs anything by itself, and it sends nothing about you. Why: an updater that installs silently needs signing first, and a check you start yourself has no privacy cost.

## Licences

- **Core: AGPL-3.0-or-later.** The addon SDK is MIT, so addon authors can choose their own licence.
- **Bundled addons** may only import the public SDK, and a script checks that (`pnpm check:boundaries`). We use the same door as outside authors.

## Working rules

- Prefer an existing, maintained library over writing our own. Add a dependency only with a reason.
- Tests never use the real network or paid AI services.
- `.lazyinn-dev/` is a private, git-ignored folder for notes. It is not a source for anything public, and its contents must never be quoted into issues, pull requests or docs.
