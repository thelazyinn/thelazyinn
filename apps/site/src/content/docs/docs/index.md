---
title: The Lazy Inn documentation
description: Guides for using The Lazy Inn and building addons with @thelazyinn/sdk 0.4.1.
---

Welcome to the documentation for **The Lazy Inn**—a free, open-source, local-first app for roleplay and storytelling with AI.

Everything lives in one searchable place, split into two halves:

## Using the app

- [Getting started](/docs/guide/getting-started) — download or open the web app, tour the screens, and keep it updated.
- [Writing a story](/docs/guide/writing-a-story) — your own openings, the story drawer, the message box, message menus, personas, and vibration.
- [Connecting an AI service](/docs/guide/connecting-ai) — bring your own API key from 9 built-in cloud services or a custom endpoint, and lock your keys with a passphrase.
- [Using a local model](/docs/guide/local-models) — run offline with Ollama, LM Studio, or KoboldCpp on your computer or home network.
- [Making pictures](/docs/guide/pictures) — illustrate a moment, paint portraits, start a character from pictures, and choose a painter.
- [Backups and moving devices](/docs/guide/backups-and-devices) — export a single `.zip` backup and restore safely with automatic safety copies.
- [Importing characters, lorebooks, and presets](/docs/guide/importing-cards-and-presets) — bring in V1/V2/V3 cards, World Info, presets, and looks, then tidy up and rewrite cards.
- [Using addons safely](/docs/guide/using-addons) — understand the sandbox, the 9 permissions, spending limits, and per-story controls.
- [Coming from SillyTavern](/docs/guide/coming-from-sillytavern) — what moves over cleanly and what does not.
- [Troubleshooting](/docs/guide/troubleshooting) — fixes for macOS Gatekeeper, Android updates, CORS, and locked passphrases.

## Building addons (SDK `0.4.1`)

- [Build an addon in 10 minutes](/docs/addons/quickstart) — scaffold, bundle, zip, and install your first addon with `@thelazyinn/sdk@0.4.1`.
- [How addons work](/docs/addons/how-it-works) — sandbox rules, permissions, limits, branching story state, and concurrency.
- [Tools, views, and windows](/docs/addons/tools-and-windows) — typed AI tools, theme-matched `View`s, windows, commands, and pages.
- [Drawing, hooks, and presets](/docs/addons/drawing-and-hooks) — customize the 17 chat parts, message looks, custom frames, takeovers, hooks, and preset extensions.
- [SDK 0.4.1 examples cookbook](/docs/addons/examples) — copy-pasteable TypeScript examples for forms, pages, takeovers, hooks, chat controls, secrets/network, library, shared state, and memory/catalog/image slots.
- [Packaging, testing, and sharing](/docs/addons/packaging-and-publishing) — `.zip` layout, validation limits, local testing, and sharing via GitHub Releases.
- [SDK 0.4.1 API reference](/docs/addons/sdk-reference) — concise map of every export in `@thelazyinn/sdk`.
- [Upgrading addons from 0.3 to 0.4](/docs/addons/upgrading-to-0-4) — what the `image` slot adds. Nothing breaks.
- [Upgrading addons from 0.2 to 0.3](/docs/addons/upgrading-to-0-3) — breaking changes and migration checklist.

## What changed

See the [changelog](/changelog) for every release, with the big changes first and the small ones after.

## Plain text for AI coding tools

Building an addon with an AI coding assistant? Point it at the static plain-text index at [`/docs/llms.txt`](/docs/llms.txt) or the complete single-file bundle at [`/docs/llms-full.txt`](/docs/llms-full.txt).
