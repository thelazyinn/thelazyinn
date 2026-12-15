---
title: Using addons safely
description: How the addon sandbox, permissions, spending limits, and per-story controls protect your stories and keys.
---

Addons let you turn a plain chat into a full RPG, visual novel, tracker suite, or custom interface—without giving third-party code free rein over your device or your API keys.

## Bundled addons

Three first-party addons come built into The Lazy Inn and run through the exact same public SDK sandbox as third-party addons:

- **Lorebooks** (`thelazyinn.lorebooks`) — injects matching world-info entries into prompts.
- **RPG Tools** (`thelazyinn.rpg-tools`) — adds stat/HP trackers, header bars, and an interactive dice roller.
- **Preset Smith** (`thelazyinn.preset-smith`) — helps draft, edit, and validate presets on its own page in the **Addons** tab.

## Installing addons

Open the **Addons** tab (or **Discover → Addons**):

- **From Discover:** browse starter addons, inspect their SDK version and permissions, and install with one click.
- **From a file or link:** install any `.zip` addon package from your device or a GitHub link.

Before an addon runs, the app shows an approval screen listing every permission it requests in plain language. Unreviewed third-party addons are clearly marked—only install addons from people you trust.

## The 9 permissions

Every action an addon takes is checked against what you approved at install time. If an update asks for a new permission, a new network host, a new frame, or a changed tool description, the addon pauses as **Needs your approval** until you review the diff.

| Permission | What the install screen says |
| :--- | :--- |
| `story.read` | Read the stories you open |
| `story.write` | Change your stories |
| `chat.control` | Use the chat for you. This can cost money |
| `chat.look` | Change how the chat looks |
| `prompt` | Shape what the AI is told |
| `ai` | Ask your AI models. This can cost money |
| `library.read` | Read your presets, lorebooks, characters and personas |
| `library.write` | Change or delete your presets and lorebooks |
| `network` | Connect to specific listed sites (or a server you enter in its settings) |

:::caution[Data-leak warning]
If an addon can both read private data (`story.read`, `library.read`, AI tools, or a `memory` slot) **and** reach outside (`network` or a custom frame), the install screen explicitly warns: *“This addon can send your story to other computers.”*
:::

## How the sandbox protects you

- **Isolated execution:** addon logic runs inside a closed-off sandboxed worker/iframe with no access to your page DOM, localStorage, database, or native bridges.
- **No access to API keys:** addons can never read your provider keys. Even if an addon stores its own secret (such as a key for a third-party image server), the app holds it encrypted and attaches it only to requests going to that exact host.
- **Safe message edits:** if an addon edits or deletes a message, the app keeps the original text so you can use **Put back the original** at any time.
- **Crash and hang recovery:** if an addon’s worker or full-screen takeover frame hangs or crashes, the app stops it cleanly without freezing your chat and gives you a button to disable or recover it.
- **Built-in spending limits:** by default, each addon is capped at **10 AI calls per turn**, **60 AI calls per hour**, **300,000 tokens per hour**, and **2,000 prompt tokens** per injection budget.

## Per-story controls

Open the right drawer inside any story and switch to the **Add-ons** tab to:

- Turn individual story addons on or off for that story alone
- Adjust per-story addon settings (with a one-click reset back to defaults)
- Choose which addon, if any, takes over the chat stage
- Control whether an addon is allowed to auto-open floating windows during replies
