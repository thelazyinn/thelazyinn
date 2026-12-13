# THE LAZY INN

A local-first, server-independent, extension-forward AI roleplay sanctuary for **Desktop** (Electron), **Android** (Capacitor), and **Web**.

> *"A cozy tavern hiding an extremely powerful roleplay engine."*

## Core Principles

- **Zero Server Dependency**: Runs 100% locally with zero login wall. Bring your own API keys (Anthropic, OpenAI, Gemini, OpenRouter, DeepSeek, Custom) or local models (Ollama, LM Studio).
- **Agentic Roleplay Harness**: Powered by `@earendil-works/pi-agent-core` & `@earendil-works/pi-ai` with a tool-calls-only 3-phase turn pipeline (`preTurn` → `mainTurn` → async `postTurn`) and **Branch-Anchored State** so swipes cleanly rewind world state.
- **Extension-Forward Architecture**: Lean, polished Core + typed swappable slots (`STT`, `TTS`, `Image`, `Memory`, `Sync`, `CatalogSource`) + additive hooks (tools, prompt anchors, slash commands, UI mount slots).
- **Core Declarative Prompt Engine (`lazyinn-preset/v1`)**: Presets declare native sliders, radio groups, toggles, sections, and conditional blocks directly in portable JSON.
- **Multi-Participant Roleplay**: Built from day one for 1-on-1 stories, multi-AI group RP / RPG parties, and multi-persona sessions.

## Workspace Layout

```text
thelazyinn/
├── packages/
│   ├── sdk/                  # @thelazyinn/sdk (MIT — published to npm)
│   ├── core/                 # @thelazyinn/core (AGPL-3.0)
│   ├── platform/             # @thelazyinn/platform (web, desktop and Android device layer)
│   ├── node-host/            # @thelazyinn/node-host (desktop main process and tests)
│   └── addons/               # Bundled essential addons (strictly @thelazyinn/sdk-only)
│       ├── lorebooks/
│       ├── rpg-tools/
│       └── preset-smith/
└── apps/
    └── inn/                  # React 19 + Vite + Tailwind v4 (+ Electron & Capacitor)
```

## Development

```bash
pnpm install
pnpm verify       # boundary check, lint, typecheck, unit tests, build
pnpm dev          # start Vite dev server
```

## Licensing

- Core application & packages: **AGPL-3.0-or-later** (see [LICENSE](./LICENSE), including the Extension Independence Note).
- Extension SDK (`packages/sdk` / `@thelazyinn/sdk`): **MIT License** (see [packages/sdk/LICENSE](./packages/sdk/LICENSE)).
