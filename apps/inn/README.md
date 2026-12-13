# `@thelazyinn/inn`

The THE LAZY INN app (bundle id `app.thelazyinn`). One React 19 + Vite + Tailwind v4 app runs on all three targets.

## Targets

- **Web:** `pnpm --filter @thelazyinn/inn build` writes a static site with an offline service worker to `dist/`.
- **Desktop:** Electron. `electron/main.ts` is the main process, `electron/preload.ts` gives the window its one narrow API, and `electron/db-helper.ts` runs SQLite in a helper process. `pnpm build` also writes these to `dist-electron/`; `pnpm desktop` runs the built app and `pnpm build:desktop` packs it with electron-builder.
- **Android:** Capacitor (`capacitor.config.ts`, `android/`).

## Development

```bash
pnpm dev            # web, at http://localhost:1420
pnpm dev:desktop    # desktop window on the dev server (run pnpm dev and pnpm build first)
```
