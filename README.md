# The Lazy Inn

**One app. Any kind of story.**

The Lazy Inn is a free and open-source app for roleplay and storytelling with AI — running on **Desktop** (macOS, Windows), **Android**, and the **Web**. Keep it as simple as a chat, or build it up into a whole game. No account needed.

[![CI](https://github.com/thelazyinn/thelazyinn/actions/workflows/ci.yml/badge.svg)](https://github.com/thelazyinn/thelazyinn/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/thelazyinn/thelazyinn?label=release)](https://github.com/thelazyinn/thelazyinn/releases/latest)
[![@thelazyinn/sdk on npm](https://img.shields.io/npm/v/%40thelazyinn%2Fsdk?label=%40thelazyinn%2Fsdk)](https://www.npmjs.com/package/@thelazyinn/sdk)
[![Licence: AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-blue.svg)](./LICENSE)
[![SDK Licence: MIT](https://img.shields.io/badge/SDK-MIT-green.svg)](./packages/sdk/LICENSE)

**[Website](https://thelazyinn.app)** · **[Open in the browser](https://web.thelazyinn.app)** · **[Download](https://thelazyinn.app/download)** · **[Features](https://thelazyinn.app/features)** · **[Addon SDK](./packages/sdk/README.md)**

---

## As simple as you like. As full as you want.

Some apps are easy, but leave you little to change. Others can do everything, once you've worked out how. Here you start easy, and add only what your story needs.

- **Start with a calm chat.** Open a story with a character and write. No dashboards, no clutter.
- **Shape it with sandboxed addons.** Addons can add tools, windows, trackers, and custom visuals to the chat — or take over the view completely — with permissions you approve. **Lorebooks**, **RPG Tools**, and **Preset Smith** come built in. Remove an addon any time and your story stays.
- **Didn't like where that went?** Swipe for another reply, or go back to any message and branch the story somewhere else. Every path is kept, and addon state like dice and trackers rolls back with it.

## Bring your own key

Connect the AI service you like with your own key, and pay them directly for what you use. We don't sell credits, add fees, or set limits. Or point the app at a local model on your own computer and pay nothing.

- Works with OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq, xAI, and OpenAI-compatible local servers.
- Use one model for everything, or override it per story or per character.
- Preview roughly what a reply could cost before you send it.
- Your keys are encrypted on your device and bound to their host. Addons cannot read them.

## Your stories are none of our business

We have no server that holds your stories, so there is nothing for us to read, sell, or lose. There is no account and no tracking.

- **Saved on your device.** Stories, characters, personas, and presets live in local SQLite storage.
- **Sent only to the AI you choose.** Requests go straight from your device to your chosen provider. With a local model, your story never leaves your machine.
- **Yours to take.** Export one backup file to move stories between devices (API keys are left out of backups on purpose, so you re-enter them on a new device).
- **Open to check.** All the code is public.

## Also inside

- **Your whole cast:** import character cards you already have, create multiple personas, and put several AI characters in one group story.
- **A memory you can see:** set the context budget and inspect the exact assembled prompt — nothing is dropped behind your back.
- **Presets without the mess:** portable JSON presets with toggles, sliders, and conditional blocks.
- **Eight looks & three reading styles:** light and dark palettes, reading fonts, and **Bubbles**, **Novel**, or **Tavern Script** chat styles.
- **Desktop tray:** replies can finish in the background after you close the window. Update checks run only when you ask.

---

## Get it

The app is still early, so expect rough edges and fast changes.

- **Web (PWA):** open [web.thelazyinn.app](https://web.thelazyinn.app) directly in your browser.
- **Desktop & Android:** visit [thelazyinn.app/download](https://thelazyinn.app/download) or grab installers directly from [GitHub Releases](https://github.com/thelazyinn/thelazyinn/releases/latest) (each release includes `SHA256SUMS.txt`).
  - **macOS (`arm64` & `x64`):** open the `.dmg` and drag to Applications. *(Optional: if macOS blocks the first launch, allow it under **System Settings → Privacy & Security → Open Anyway**.)*
  - **Windows (`x64`):** installers are currently unsigned (if SmartScreen appears, click **More info → Run anyway**).
  - **Android (`.apk`):** release-signed APK with sandboxed addons enabled. If Google Play Protect warns about a direct APK install, tap **More details → Install anyway**.

---

## Build an addon

The addon SDK is published on npm under the **MIT Licence** with zero runtime dependencies:

```bash
npm install @thelazyinn/sdk
```

- Read the SDK guide in [packages/sdk/README.md](./packages/sdk/README.md).
- Browse working examples in [packages/sdk/examples](./packages/sdk/examples) (`dice`, `mood-card`) and the first-party bundled addons in [packages/addons](./packages/addons) (`lorebooks`, `rpg-tools`, `preset-smith`), which strictly consume only `@thelazyinn/sdk`.

---

## Run from source

Requires **Node 22+** and **pnpm 10**.

```bash
pnpm install
pnpm dev                                        # web app at http://localhost:1420
pnpm --filter @thelazyinn/site dev              # website at http://localhost:4321
pnpm build                                      # build every package and app
pnpm --filter @thelazyinn/inn desktop           # desktop app (after pnpm build)
```

### Verify everything

```bash
pnpm verify                                     # boundaries, lint, types, tests, build
pnpm --filter @thelazyinn/inn e2e               # end-to-end suite (after pnpm build)
```

### Build installers locally

Run `pnpm build` first:

```bash
cd apps/inn
pnpm exec electron-builder --mac dmg zip --arm64 --x64   # macOS
pnpm exec electron-builder --win nsis --x64              # Windows (build on Windows)
```

Android build instructions live in [apps/inn/README.md](./apps/inn/README.md).

---

## Workspace layout

```text
thelazyinn/
├── apps/
│   ├── inn/                  # React 19 + Vite + Tailwind v4 (+ Electron & Capacitor)
│   └── site/                 # Astro static website (thelazyinn.app)
├── packages/
│   ├── sdk/                  # @thelazyinn/sdk (MIT, zero deps, published to npm)
│   ├── core/                 # @thelazyinn/core (engine, storage, presets, addon host)
│   ├── platform/             # @thelazyinn/platform (web, desktop & Android bridges)
│   ├── node-host/            # @thelazyinn/node-host (desktop main process & test host)
│   └── addons/               # bundled addons (lorebooks, rpg-tools, preset-smith)
├── docs/                     # architecture, decisions, content policy
└── registry/                 # curated Discover registry format & items
```

---

## Community & contributing

The Lazy Inn grows with its community — you don't have to write code to help. Share presets, characters, lorebooks, or addons, report bugs, or send a pull request.

- [Contributing Guide](./CONTRIBUTING.md)
- [Code of Conduct](./CODE_OF_CONDUCT.md)
- [Security Policy](./SECURITY.md)
- [Architecture](./docs/architecture.md) and [Decisions](./docs/decisions.md)

## Licence

- The app, website, and core packages: **AGPL-3.0-or-later** (see [LICENSE](./LICENSE)).
- The addon SDK (`packages/sdk`, `@thelazyinn/sdk`): **MIT** (see [packages/sdk/LICENSE](./packages/sdk/LICENSE)).
