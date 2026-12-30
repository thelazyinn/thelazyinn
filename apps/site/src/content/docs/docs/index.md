---
title: The Lazy Inn documentation
description: Guides for using The Lazy Inn and building addons with the @thelazyinn/sdk.
---

Welcome to the documentation for **The Lazy Inn**—a free, open-source, local-first app for roleplay and storytelling with AI.

New here? Take the part you need below. In the app, the small **ⓘ** beside a section opens its page here.

## Quick start for each part of the app

### Your first story

1. Open **Settings → Connections**, pick a service, and paste your key.
2. Choose a **Main model** in **Settings → Models**.
3. Pick someone in **Discover** or **Library**, start a story, and write.

More: [Getting started](/docs/guide/getting-started) · [Writing a story](/docs/guide/writing-a-story)

### Stories

1. Press **New story** and choose who is in it.
2. Write what you do or say. Press **Write this reply again** for another version.
3. Open the side panel at the top right to change anything for this story only.

More: [The story side panel](/docs/guide/story-panel) · [The AI’s memory](/docs/guide/memory)

### Library

1. **Characters**: press **+ New** to write one, import a card, or start from pictures.
2. **Personas**: make yourself, and turn on **Use for new stories**.
3. **Presets** change how the AI writes. **Lorebooks** hold facts about your world.

More: [Characters and personas](/docs/guide/characters-and-personas) · [Presets](/docs/guide/presets) · [Lorebooks](/docs/guide/lorebooks) · [Importing](/docs/guide/importing-cards-and-presets)

### Discover

1. Choose characters, looks and presets, or addons.
2. Look inside, then add what you like. It is saved in your library.

More: [Discover](/docs/guide/discover)

### Addons

1. Find one in **Discover**, or install a `.zip` file or GitHub link in **Addons**.
2. Read what it may do, and allow it.
3. Turn it on or off for one story in the side panel.

More: [Using addons safely](/docs/guide/using-addons)

### Models

1. **Main model** writes your stories. It is the only one you need.
2. **Helper model** does small jobs. Pick a cheap, fast one.
3. Add pictures, voice and dictation when you want them.

More: [Choosing models](/docs/guide/models) · [Connecting an AI service](/docs/guide/connecting-ai) · [Usage and cost](/docs/guide/usage)

### Pictures

1. Choose who does the **Painting** in **Settings → Models → Pictures**.
2. Open a message’s menu and choose **Illustrate this moment**.

More: [Making pictures](/docs/guide/pictures)

### Voice and dictation

1. Choose a model under **Reading aloud** or **Dictation** in **Settings → Voice**.
2. Press **Read aloud** under a reply, or the microphone in the message box.

More: [Reading aloud](/docs/guide/reading-aloud) · [Dictation](/docs/guide/dictation) · [Voice mode](/docs/guide/voice-mode)

### Appearance

1. Open **Settings → Appearance**.
2. Choose a chat layout, a theme and a story typeface.

More: [Appearance](/docs/guide/appearance)

### Backup and sync

1. Open **Settings → Backup and sync** and save a backup. Keys are never in it.
2. To move to another device, restore that file there.

More: [Backups](/docs/guide/backups-and-devices) · [Syncing between devices](/docs/guide/sync)

## Every guide

### Stories

- [Getting started](/docs/guide/getting-started) — download or open the web app, and look around.
- [The iPhone and iPad app](/docs/guide/iphone) — install it with AltStore or SideStore, and keep it running.
- [Writing a story](/docs/guide/writing-a-story) — openings, the message box and message menus.
- [The story side panel](/docs/guide/story-panel) — everything you can set for one story.
- [The AI’s memory](/docs/guide/memory) — what to do when a story gets long.
- [Reading aloud](/docs/guide/reading-aloud) — one voice, or a narrator with characters.
- [Dictation](/docs/guide/dictation) — speak your messages, with names spelled right.
- [Voice mode](/docs/guide/voice-mode) — talk with your characters out loud.
- [Making pictures](/docs/guide/pictures) — illustrate a moment, paint portraits, and choose a painter.

### Library and Discover

- [Characters and personas](/docs/guide/characters-and-personas) — the people in your stories, and who you are.
- [Presets](/docs/guide/presets) — how the AI writes: length, mood, pace.
- [Lorebooks](/docs/guide/lorebooks) — facts about your world, when they come up.
- [Importing cards & presets](/docs/guide/importing-cards-and-presets) — bring in cards, lorebooks and presets, and tidy them.
- [Discover](/docs/guide/discover) — ready characters, looks and addons.

### Settings

- [Connecting an AI service](/docs/guide/connecting-ai) — your own key, and how it is protected.
- [Using a local model](/docs/guide/local-models) — Ollama, LM Studio or KoboldCpp.
- [Choosing models](/docs/guide/models) — one for each job.
- [Usage and cost](/docs/guide/usage) — what your stories cost, and how to spend less.
- [Appearance](/docs/guide/appearance) — layout, themes, fonts and vibration.
- [Using addons safely](/docs/guide/using-addons) — permissions, limits and per-story controls.
- [Backups and moving devices](/docs/guide/backups-and-devices) — one file with everything.
- [Syncing between devices](/docs/guide/sync) — your stories on all your devices.

### Help

- [Coming from SillyTavern](/docs/guide/coming-from-sillytavern) — what moves over and what doesn’t.
- [Troubleshooting](/docs/guide/troubleshooting) — when something doesn’t work.

## Building addons (SDK)

- [Build an addon in 10 minutes](/docs/addons/quickstart) — scaffold, bundle, zip, and install your first addon with `@thelazyinn/sdk`.
- [How addons work](/docs/addons/how-it-works) — sandbox rules, permissions, limits, branching story state, and concurrency.
- [Tools, views, and windows](/docs/addons/tools-and-windows) — typed AI tools, theme-matched `View`s, windows, commands, and pages.
- [Drawing, hooks, and presets](/docs/addons/drawing-and-hooks) — customize the 17 chat parts, message looks, custom frames, takeovers, hooks, and preset extensions.
- [SDK examples cookbook](/docs/addons/examples) — copy-pasteable TypeScript examples for forms, pages, takeovers, hooks, chat controls, secrets/network, library, shared state, quick choices, pictures, and reading aloud.
- [Packaging, testing, and sharing](/docs/addons/packaging-and-publishing) — `.zip` layout, validation limits, local testing, and sharing via GitHub Releases.
- [SDK API reference](/docs/addons/sdk-reference) — concise map of every export in `@thelazyinn/sdk`.
- [Upgrading addons from 0.4 to 0.5](/docs/addons/upgrading-to-0-5) — what the app now does itself, and the new AI calls.
- [Upgrading addons from 0.3 to 0.4](/docs/addons/upgrading-to-0-4) — what the `image` slot adds. Nothing breaks.
- [Upgrading addons from 0.2 to 0.3](/docs/addons/upgrading-to-0-3) — breaking changes and migration checklist.

## What changed

See the [changelog](/changelog) for every release, with the big changes first and the small ones after.

## Plain text for AI coding tools

Building an addon with an AI coding assistant? Point it at the static plain-text index at [`/docs/llms.txt`](/docs/llms.txt) or the complete single-file bundle at [`/docs/llms-full.txt`](/docs/llms-full.txt).
