# `@thelazyinn/inn`

The THE LAZY INN app (bundle id `app.thelazyinn`). One React 19 + Vite + Tailwind v4 app runs on all three targets.

## Targets

- **Web:** `pnpm --filter @thelazyinn/inn build` writes a static site with an offline service worker to `dist/`.
- **Desktop:** Electron. `electron/main.ts` is the main process, `electron/preload.ts` gives the window its one narrow API, and `electron/db-helper.ts` runs SQLite in a helper process. `pnpm build` also writes these to `dist-electron/`; `pnpm desktop` runs the built app and `pnpm build:desktop` packs it with electron-builder.
- **Android:** Capacitor (`capacitor.config.ts`, `android/`). The page runs the same app, and Capacitor plugins do the native work. There is no Java of our own beyond `MainActivity`.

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

`patches/` holds a one-line fix that lets `capacitor-stream-http` build with the current Android tools. The bridge is tested on a computer by `packages/node-host/tests/capacitor-bridge.test.ts`, against stand-ins for the plugins.

## End-to-end check

`pnpm --filter @thelazyinn/inn e2e` (after `pnpm build`) drives the built web app in Electron's Chromium and the real desktop app through the Chrome DevTools Protocol, with no extra packages. It checks that stories survive killing the app on both, that a second browser window waits and can take over with "Use here instead", and that a backup from one restores on the other. On Linux without a screen it runs under `xvfb-run`. `e2e/desktop-host.mjs` only answers the save dialog with a fixed path; `e2e/web-host.mjs` serves `dist/` on `127.0.0.1`.

The screen in `src/App.tsx` is a small check screen for Phase 1.3 (stories, backup, restore), not the real interface.
