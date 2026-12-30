<div align="center">

<img src="./apps/inn/public/icon-192.png" alt="The Lazy Inn icon" width="84" height="84" />

# The Lazy Inn

**One app. Any kind of story.**

A free, open-source, local-first app for roleplay and storytelling with AI — running on **Desktop** (macOS & Windows), **Android**, **iPhone & iPad**, and the **Web**.  
Keep it as calm as a book, or build it up into a full tabletop game with sandboxed addons. No account needed.

[![CI](https://github.com/thelazyinn/thelazyinn/actions/workflows/ci.yml/badge.svg)](https://github.com/thelazyinn/thelazyinn/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/thelazyinn/thelazyinn?label=release)](https://github.com/thelazyinn/thelazyinn/releases/latest)
[![@thelazyinn/sdk on npm](https://img.shields.io/npm/v/%40thelazyinn%2Fsdk?label=%40thelazyinn%2Fsdk)](https://www.npmjs.com/package/@thelazyinn/sdk)
[![Licence: AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-blue.svg)](./LICENSE)
[![SDK Licence: MIT](https://img.shields.io/badge/SDK-MIT-green.svg)](./packages/sdk/LICENSE)

**[Website](https://thelazyinn.app)** · **[Open Web App](https://web.thelazyinn.app)** · **[Download](https://thelazyinn.app/download)** · **[Documentation](https://thelazyinn.app/docs)** · **[Changelog](https://thelazyinn.app/changelog)** · **[Roadmap](#roadmap)** · **[Addon Template](https://github.com/thelazyinn/addon-template)**

<br />

<img src="./docs/images/hero-story.png" alt="The Lazy Inn desktop workspace showing a story with Maren Holloway and the story details drawer" width="100%" />

</div>

---

## Why The Lazy Inn?

Most roleplay frontends make you pick between *simple but rigid* and *powerful but buried in dashboards*. The Lazy Inn starts as a quiet writing sanctuary and grows only when you ask it to:

- **Sanctuary, not a dashboard** — Open a story and write. Switch between **Bubbles**, **Novel**, and **Tavern Script** layouts across **8 themes** (dark & light) with customizable reading typography.
- **Branching stories & full state rollback** — Swipe for alternate replies or branch from any earlier message. Every path is preserved in local SQLite, and addon state (moods, HP, scene trackers) rolls back with the branch automatically.
- **Pictures when you want them** — Illustrate a story moment, paint character and persona portraits, or start a character from a few pictures. The app writes for the kind of model you picked, keeps people and clothes the same from picture to picture, and makes nothing until you ask. Works with cloud services and your own ComfyUI.
- **Voices and dictation** — Hear a message in one voice, or performed with a narrator, a voice for each character and feeling. Say your next line instead of typing it; the app knows the names in your story. Or open voice mode and talk with your characters out loud.
- **Character tools** — Tidy up imported cards, rewrite a single field with AI, and write or generate your own story opening.
- **Sandboxed, permission-gated addons** — Addons run in an isolated worker/iframe sandbox with **9 plain-language permissions**, spending/token caps, and typed AI tool calls—no XML scraping, no raw access to your API keys. A **Mood Tracker** comes built in, made with the same public MIT SDK.
- **100% local-first & bring your own key** — No login wall, no cloud database, no subscription markup, no tracking. Stories live on your device, requests go straight to the AI service or local model you choose, and backups are single `.zip` files you own. While sync is on, the app sends [a few anonymous numbers](https://thelazyinn.app/privacy) once a day; one switch in Settings, Sync turns that off.

---

## Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/appearance.png" alt="Appearance settings with Bubbles, Novel, and Tavern Script layouts plus color themes" />
      <p align="center"><strong>Themes & reading styles</strong> — 8 built-in looks, live typography preview, and Bubbles, Novel, or Tavern Script layouts.</p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/images/addons.png" alt="Addons screen inspecting an addon's permissions and limits" />
      <p align="center"><strong>Sandboxed addons</strong> — Inspect permissions, token limits, and tools before approving. Install from a file or GitHub link.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/discover.png" alt="Discover screen showing starter characters Marta the Innkeeper, Pip the Lantern Keeper, and Professor Wren" />
      <p align="center"><strong>Discover & Library</strong> — Import V1/V2/V3 PNG & JSON character cards, embedded lorebooks, presets, and starter worlds.</p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="./docs/images/mobile-story.png" alt="The Lazy Inn running on mobile with Maren Holloway" width="235" />
      <p align="center"><strong>First-class mobile</strong> — Same engine, sandboxed addons, and local SQLite on Android and mobile PWA.</p>
    </td>
  </tr>
</table>

---

## Install & Download

| Platform | How to get it | Updates |
| :--- | :--- | :--- |
| **Web (PWA)** | Open [web.thelazyinn.app](https://web.thelazyinn.app) | Automatic background service-worker updates |
| **macOS** (`arm64` & `x64`) | Download `.dmg` from [thelazyinn.app/download](https://thelazyinn.app/download) | In-app SHA-256 verified `.dmg` download & open |
| **Windows** (`x64`) | Download installer from [thelazyinn.app/download](https://thelazyinn.app/download) | In-app download with **Restart to install** |
| **Android** (`.apk`) | Download signed `.apk` from [thelazyinn.app/download](https://thelazyinn.app/download) | In-app SHA-256 verified APK download & native update prompt |
| **iPhone & iPad** (`.ipa`) | Add `https://thelazyinn.app/altstore.json` to AltStore or SideStore ([guide](https://thelazyinn.app/docs/guide/iphone)) | Through AltStore or SideStore |

Every GitHub Release ships with `SHA256SUMS.txt` on the [Releases page](https://github.com/thelazyinn/thelazyinn/releases/latest).

<details>
<summary>First-launch notes for macOS, Windows, Android, and iPhone</summary>

- **macOS:** Builds are currently ad-hoc signed rather than notarized. If Gatekeeper blocks first launch, open **System Settings → Privacy & Security → Open Anyway**, or run `xattr -dr com.apple.quarantine "/Applications/The LazyInn.app"`.
- **Windows:** Installers are not yet Authenticode-signed. If SmartScreen appears, click **More info → Run anyway**.
- **Android:** APKs are release-signed. If Google Play Protect warns about direct sideloading, tap **More details → Install anyway**. On first in-app update, Android will ask you to allow *Install unknown apps* for The Lazy Inn.
- **iPhone & iPad:** The app is unsigned, and AltStore or SideStore signs it with your own Apple ID. With a free one it has to be renewed every 7 days, which both tools do for you.

See the [Troubleshooting guide](https://thelazyinn.app/docs/guide/troubleshooting) for more details.
</details>

---

## AI Providers & Local Models

Connect any cloud provider with your own key or run **100% offline** with a local server:

- **Built-in cloud services (12):** OpenRouter, NanoGPT, OpenAI, Anthropic, Google Gemini, Google Vertex AI, DeepSeek, Mistral, Groq, Together, xAI, and ElevenLabs for voices.
- **Built-in local servers (4):** Ollama (`localhost:11434`), LM Studio (`localhost:1234`), KoboldCpp (`localhost:5001`), ComfyUI for pictures (`localhost:8188`), plus plain `http://` support for home LAN addresses (`192.168.*`, `10.*`, `.local`).
- **Custom endpoints:** Any OpenAI-style, Anthropic, or Google Gemini compatible server.
- **Key safety:** API keys are encrypted at rest on device, optionally locked with a user passphrase, isolated from addons, and never written to backup `.zip` files.

Read the full setup guides for [Cloud AI services](https://thelazyinn.app/docs/guide/connecting-ai) and [Local models](https://thelazyinn.app/docs/guide/local-models).

---

## Coming from SillyTavern?

| What you have | How it moves over |
| :--- | :--- |
| **Character cards (V1 / V2 / V3 PNG & JSON)** | **Library → Characters → Import** — preserves portraits, alternate greetings, tags, and unknown extension fields |
| **Embedded & standalone World Info / Lorebooks** | Extracted automatically from cards, or imported directly under **Library → Lorebooks** |
| **SillyTavern / NemoEngine presets** | **Library → Presets → Import** turns them into presets with toggles and sliders, and **Tidy up with AI** can sort them into sections |
| **Chat logs & ST extensions** | Not imported (SillyTavern extensions rely on direct DOM access); see [Coming from SillyTavern](https://thelazyinn.app/docs/guide/coming-from-sillytavern) |

---

## Build an Addon (`@thelazyinn/sdk`)

The public extension SDK is **MIT-licensed** with **zero runtime dependencies** (`@thelazyinn/sdk`). Addons can register slash commands, typed AI tools, theme-matched `View` panels, floating windows, custom `defineFrame` UIs, full-stage takeovers, lifecycle hooks, preset extensions, and Discover catalogs, and ask the app to choose, paint, or read aloud with the models the user picked. Most addons written for 0.3 and 0.4 [keep working](https://thelazyinn.app/docs/addons/upgrading-to-0-5).

### Fastest start

Click **Use this template** on **[thelazyinn/addon-template](https://github.com/thelazyinn/addon-template)** (pre-configured with TypeScript, `esbuild`, cross-platform `.zip` packaging, GitHub Releases CI, and an `AGENTS.md` for AI coding tools), or install directly:

```bash
npm install @thelazyinn/sdk
```

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "d",
      description: "Roll one die",
      usage: "/d 20",
      execute(args) {
        const sides = Math.min(1000, Math.max(2, Number(args.trim() || 6)));
        const roll = ((crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % sides) + 1;
        return {
          text: `d${sides}: ${roll}`,
          view: { type: "badge", text: String(roll), tone: "accent" },
        };
      },
    });
  },
});
```

- **10-minute Quickstart:** [thelazyinn.app/docs/addons/quickstart](https://thelazyinn.app/docs/addons/quickstart)
- **Feature-by-Feature Examples Cookbook:** [thelazyinn.app/docs/addons/examples](https://thelazyinn.app/docs/addons/examples)
- **SDK API Reference:** [thelazyinn.app/docs/addons/sdk-reference](https://thelazyinn.app/docs/addons/sdk-reference)
- **Plain-text docs for AI coding assistants:** [thelazyinn.app/docs/llms.txt](https://thelazyinn.app/docs/llms.txt) · [thelazyinn.app/docs/llms-full.txt](https://thelazyinn.app/docs/llms-full.txt)
- **In-repo examples & bundled addons:** [packages/sdk/examples](./packages/sdk/examples) (`dice`, `mood-card`) · [packages/addons](./packages/addons) (`mood-tracker`)

---

## Documentation

| Using the app | Building addons (SDK) |
| :--- | :--- |
| [Getting started](https://thelazyinn.app/docs/guide/getting-started) | [Build an addon in 10 minutes](https://thelazyinn.app/docs/addons/quickstart) |
| [Writing a story](https://thelazyinn.app/docs/guide/writing-a-story) | [How addons work (sandbox, permissions, state)](https://thelazyinn.app/docs/addons/how-it-works) |
| [Connecting an AI service](https://thelazyinn.app/docs/guide/connecting-ai) | [Tools, views, and windows](https://thelazyinn.app/docs/addons/tools-and-windows) |
| [Using a local model](https://thelazyinn.app/docs/guide/local-models) | [Drawing, hooks, and presets](https://thelazyinn.app/docs/addons/drawing-and-hooks) |
| [Making pictures](https://thelazyinn.app/docs/guide/pictures) · [Reading aloud](https://thelazyinn.app/docs/guide/reading-aloud) · [Dictation](https://thelazyinn.app/docs/guide/dictation) · [Voice mode](https://thelazyinn.app/docs/guide/voice-mode) | [SDK examples cookbook](https://thelazyinn.app/docs/addons/examples) |
| [Backups & moving devices](https://thelazyinn.app/docs/guide/backups-and-devices) | [Packaging, testing, and sharing](https://thelazyinn.app/docs/addons/packaging-and-publishing) |
| [Importing cards, lorebooks & presets](https://thelazyinn.app/docs/guide/importing-cards-and-presets) | [SDK API reference](https://thelazyinn.app/docs/addons/sdk-reference) |
| [Using addons safely](https://thelazyinn.app/docs/guide/using-addons) | [Upgrading from 0.4 to 0.5](https://thelazyinn.app/docs/addons/upgrading-to-0-5) |
| [Coming from SillyTavern](https://thelazyinn.app/docs/guide/coming-from-sillytavern) | [Older upgrades](https://thelazyinn.app/docs/addons/upgrading-to-0-4) |
| [Troubleshooting](https://thelazyinn.app/docs/guide/troubleshooting) | [Changelog](https://thelazyinn.app/changelog) |

---

## Development

Requires **Node 22+** and **pnpm 10**.

The sync engine, [knapsync](https://github.com/thelazyinn/knapsync), is a git submodule. Fetch it after cloning (also in each new worktree), and again when a pull changes it:

```bash
git submodule update --init
```

```bash
pnpm install
pnpm dev                                        # web app at http://localhost:1420
pnpm --filter @thelazyinn/site dev              # website & docs at http://localhost:4321
pnpm build                                      # build every package and app
pnpm --filter @thelazyinn/inn desktop           # run Electron desktop app (after pnpm build)
```

### Verification & packaging

```bash
pnpm verify                                     # boundaries, Biome lint, typecheck, tests, build
pnpm --filter @thelazyinn/inn e2e               # end-to-end & sandbox attack suite (after pnpm build)
```

<details>
<summary>Build desktop & Android installers locally</summary>

Run `pnpm build` first:

```bash
cd apps/inn
pnpm exec electron-builder --mac dmg zip --arm64 --x64   # macOS
pnpm exec electron-builder --win nsis --x64              # Windows (run on Windows)
```

Android and iPhone build instructions live in [apps/inn/README.md](./apps/inn/README.md).
</details>

### Workspace layout

```text
thelazyinn/
├── apps/
│   ├── inn/                  # React 19 + Vite + Tailwind v4 (+ Electron & Capacitor)
│   ├── counter/              # adds up anonymous totals about sync (Cloudflare Worker)
│   └── site/                 # Astro + Starlight website & docs (thelazyinn.app)
├── packages/
│   ├── sdk/                  # @thelazyinn/sdk (MIT, zero deps, published to npm)
│   ├── knapsync/             # encrypted sync engine (git submodule, MIT, its own repository)
│   ├── core/                 # @thelazyinn/core (engine, SQLite storage, presets, addon host)
│   ├── platform/             # @thelazyinn/platform (web, Electron & phone bridges)
│   ├── node-host/            # @thelazyinn/node-host (desktop main process & test host)
│   └── addons/               # bundled addon (mood-tracker)
├── docs/                     # architecture, decisions, content policy, README screenshots
└── registry/                 # curated Discover registry source & build script
```

---

## Roadmap

Core features ship natively out of the box, AI services are added to the app itself, and optional gameplay modules ship as first-party addons. Have a suggestion? Open an [issue](https://github.com/thelazyinn/thelazyinn/issues).

<details open>
<summary><strong>Shell & reading feel</strong></summary>

- [x] Seamless desktop title bar
- [x] Smooth streaming text reveal
- [ ] Branch map & fork story
- [ ] Director’s note (OOC whisper)
- [ ] Story bookmarks & chapters
- [ ] Global full-text search
- [x] Group-chat participant bubble colors
- [ ] Theme background pictures
- [ ] Command palette & shortcut sheet

</details>

<details>
<summary><strong>Story intelligence, memory & creation</strong></summary>

- [x] Automatic long-story memory
- [ ] Long-term character memory
- [ ] "Previously on…" story recaps
- [ ] Multi-model swipe & compare
- [ ] AI theme & character generators
- [ ] Interactive choice & questionnaire cards

</details>

<details>
<summary><strong>Multimodal, sync & tools</strong></summary>

- [x] Image generation (scene pictures and portraits)
- [x] Text-to-speech (TTS)
- [x] Speech-to-text (STT / dictation)
- [ ] Ambience & soundscape studio
- [x] Cross-device encrypted sync, with an optional password
- [ ] MCP client bridge

</details>

<details>
<summary><strong>First-party addons & distribution</strong></summary>

- [ ] Visual Novel / Stage Mode
- [ ] 3D physics dice & fate/tarot deck
- [ ] Outside card feeds
- [ ] Milo (the tavern pet)
- [ ] Multiplayer rooms (WebRTC / LAN)
- [ ] Community Addons Hub
- [ ] Homebrew tap
- [ ] Linux builds
- [ ] App signing & notarization

</details>

---

## Community & Contributing

You don’t have to write TypeScript to help The Lazy Inn grow—sharing characters, presets, lorebooks, themes, bug reports, or docs improvements helps just as much as code PRs.

- **[Contributing Guide](./CONTRIBUTING.md)** — PR workflow, architecture guardrails, and coding conventions
- **[Issue Tracker](https://github.com/thelazyinn/thelazyinn/issues)** — bug reports, feature requests, and SDK feedback
- **[Architecture](./docs/architecture.md)** & **[Decisions](./docs/decisions.md)** — how storage, prompt assembly, and the sandbox fit together
- **[Code of Conduct](./CODE_OF_CONDUCT.md)** & **[Security Policy](./SECURITY.md)**

## Licence

- The app, website, docs, and core packages: **AGPL-3.0-or-later** ([LICENSE](./LICENSE))
- The addon SDK (`packages/sdk`, `@thelazyinn/sdk`): **MIT** ([packages/sdk/LICENSE](./packages/sdk/LICENSE))
- The sync engine (`packages/knapsync`): **MIT**, in [its own repository](https://github.com/thelazyinn/knapsync)
