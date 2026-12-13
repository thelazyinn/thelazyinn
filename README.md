# THE LAZY INN

A local-first, server-independent, extension-forward AI roleplay sanctuary for **Desktop** (Electron), **Android** (Capacitor), and **Web**.

> *"A cozy tavern hiding an extremely powerful roleplay engine."*

## What it is

A calm chat app for long roleplay stories. It runs on your own device, with no account and no server of ours. You bring your own AI provider key, or point it at a local model.

## Status

Early. Nothing is released yet.

- **Desktop** (macOS, Windows) builds and runs. Installers are unsigned, so your system will warn you.
- **Android** builds, but it has not been tried on a real phone yet.
- **Web** builds as an installable PWA.
- All main screens are there, and they are new. Expect rough edges and changes.

## Features

- Stories that branch. Swipe to another reply and the story state rolls back with it.
- Single characters, group stories with several AI characters, and several personas.
- Your own AI keys, encrypted on the device and tied to one server. Local models work too.
- Addons that run sandboxed, with permissions you approve. Lorebooks, RPG tools and a preset editor come with the app.
- Presets written as portable JSON, with toggles, sliders and conditional blocks.
- Backups you can move between devices.
- A memory limit you set, so long stories never lose messages behind your back.
- Desktop tray, so a reply can finish after you close the window.
- Update checks only when you ask. Nothing downloads by itself.

## Run it

You need Node 22 or newer and pnpm 10.

```bash
pnpm install
pnpm dev                                        # web, at http://localhost:1420
pnpm build                                      # builds every package and the app
pnpm --filter @thelazyinn/inn desktop           # desktop app, after pnpm build
```

## Build installers

Run `pnpm build` first.

```bash
cd apps/inn
pnpm exec electron-builder --mac dmg zip --arm64 --x64   # macOS
pnpm exec electron-builder --win nsis --x64              # Windows, build this on Windows
```

Files go to `apps/inn/release/`. The **Build installers** GitHub Action does the same for macOS and Windows, and builds a debug-signed Android APK. You start it by hand and it publishes nothing. Android steps are in [apps/inn/README.md](./apps/inn/README.md).

## Check everything

```bash
pnpm verify                        # boundary check, lint, types, tests, build
pnpm --filter @thelazyinn/inn e2e  # the built app, end to end
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) to help, and [docs/decisions.md](./docs/decisions.md) for why things are built this way.

## Workspace layout

```text
thelazyinn/
├── packages/
│   ├── sdk/                  # @thelazyinn/sdk (MIT, not on npm yet)
│   ├── core/                 # @thelazyinn/core (AGPL-3.0)
│   ├── platform/             # @thelazyinn/platform (web, desktop and Android device layer)
│   ├── node-host/            # @thelazyinn/node-host (desktop main process and tests)
│   └── addons/               # bundled addons, using only the public SDK
└── apps/
    └── inn/                  # React 19 + Vite + Tailwind v4 (+ Electron and Capacitor)
```

## Licence

- The app and its packages: **AGPL-3.0-or-later** (see [LICENSE](./LICENSE)).
- The addon SDK (`packages/sdk`, `@thelazyinn/sdk`): **MIT** (see [packages/sdk/LICENSE](./packages/sdk/LICENSE)).
