# `@thelazyinn/inn`

The THE LAZY INN app (bundle id `app.thelazyinn`). One React 19 + Vite + Tailwind v4 app runs on every target.

## Targets

- **Web:** `pnpm --filter @thelazyinn/inn build` writes a static site with an offline service worker to `dist/`.
- **Desktop:** Electron. `electron/main.ts` is the main process, `electron/preload.ts` gives the window its one narrow API, and `electron/db-helper.ts` runs SQLite in a helper process. `pnpm build` also writes these to `dist-electron/`; `pnpm desktop` runs the built app and `pnpm build:desktop` packs it with electron-builder.
- **Android:** Capacitor (`capacitor.config.ts`, `android/`). The page runs the same app, and Capacitor plugins do the native work. Our own Java is `MainActivity`, `InnRequestPlugin`, which sends the storage requests sync needs, and `InnDisplayPlugin`, which slows the screen down in voice mode.
- **iPhone and iPad:** Capacitor (`ios/`), with Swift packages and no CocoaPods. Our own Swift is `InnRequestPlugin`, the counterpart of Android's, `InnReplyPlugin`, which asks iOS for time to finish a reply, and `CapacitorView.swift`, which holds the page, the back swipe and the folders kept out of backups.

## Development

```bash
pnpm dev            # web, at http://localhost:1420
pnpm dev:desktop    # desktop window on the dev server (run pnpm dev and pnpm build first)
```

## Android

Capacitor's command-line tool needs Node 24 or newer. On a computer with the Android SDK:

```bash
pnpm --filter @thelazyinn/inn build
cd apps/inn && npx cap sync android   # copies dist/ into the Android project
cd android && ./gradlew installDebug  # onto a connected phone
```

## iPhone and iPad

On a Mac with Xcode 26 or newer:

```bash
pnpm --filter @thelazyinn/inn... build
cd apps/inn && npx cap sync ios       # copies dist/ into the iPhone project
npx cap open ios                      # run it in a simulator from Xcode
node ios/build-ipa.mjs                # the unsigned .ipa and altstore.json, in release/
```

A new Swift file has to be added to the project in Xcode. The version comes from `package.json`. **Build the iPhone and iPad app** in GitHub Actions makes a test build without releasing anything.

The iPhone can't be driven by the end-to-end check. Before releasing a change to addon sandboxes, run `e2e/attack.js` in the app too, through Safari's web inspector.

`patches/` holds small fixes: `capacitor-stream-http` builds with the current Android tools and Capacitor 9 on iPhone, waits for models that think for long and refuses redirects in the same words as Android, and `@capacitor-community/sqlite` builds with Capacitor 9 on iPhone. The bridge is tested on a computer by `packages/node-host/tests/capacitor-bridge.test.ts`, against stand-ins for the plugins.

## End-to-end check

`pnpm --filter @thelazyinn/inn e2e` (after `pnpm build`) drives the built web app in Electron's Chromium and the real desktop app through the Chrome DevTools Protocol, with no extra packages. It goes through the first start, connects a pretend AI on this computer, and writes a story. It then checks that stories survive killing the app, that a second browser window waits and can take over, that backups restore in both directions, that the desktop page can't see the AI key, and that a hostile addon (`e2e/attack.js`) gets nowhere. It needs Node 22.18 or newer. On Linux without a screen it runs under `xvfb-run`. `e2e/desktop-host.mjs` only answers the save dialog with a fixed path; `e2e/web-host.mjs` serves `dist/` on `127.0.0.1`.

`e2e/sync.mjs`, run by the same command, syncs a browser with a desktop through a pretend S3 bucket and two desktops through a pretend WebDAV account, then changes the same card and story on both, answers the question on one device and checks that the other follows. It also turns on key sync and checks that a key arrives without being typed. Its last run starts knapsync's relay in Cloudflare's local runtime, so run `pnpm install` once in `packages/knapsync/relay`.

A sync code carries the relay's address (default `relay.thelazyinn.app`). `LAZYINN_RELAY=relay.example.com pnpm build` puts a different one in new codes, or `LAZYINN_RELAY=""` disables the default so devices sync through storage alone. Setting `inn.relay` in local storage does the same to a built app.

## Where things are

| Folder | What it holds |
| --- | --- |
| `src/App.tsx` | Opening states, the tabs, and work that goes on behind every screen. |
| `src/lib/` | The engine and its React hooks, places (`#/story/<id>`), themes, settings, error texts, the bundled addons. |
| `src/ui/` | Shared controls, windows, menus and layouts. |
| `src/screens/story/` | Story list, chat, message box, details. |
| `src/screens/library/` | Characters, personas, presets, lorebooks, saved texts. |
| `src/screens/addons/` | Installing and running addons, and drawing what they send. |
| `src/screens/discover/` | The registry of shared things (`registry/` in this repository). |
| `src/screens/voice/` | Reading aloud, the microphone, dictation, and the moving light for both. |
| `src/screens/pictures/` | Making pictures, portraits and Looks. |
| `src/screens/settings/` | First start, connections, models, appearance, backups. |

In development, `await ask("chats.list")` reaches the engine from the page console.
