---
title: Using addons safely
description: How the addon sandbox, permissions, spending limits, and per-story controls protect your stories and keys.
---

Addons let you turn a plain chat into a full RPG, visual novel, tracker suite, or custom interface—without giving third-party code free rein over your device or your API keys.

## What addons are for

Everything the app needs is part of the app: lorebooks, presets, pictures, voices, sync and long stories all work without an addon. Addons add something extra, or turn a story into something different.

One comes with the app and runs in the same sandbox as everyone else’s:

- **Mood Tracker** (`thelazyinn.mood-tracker`) — follows how each character feels, with six stats on a hexagon and a map of their mood. It is off until you turn it on.

### Mood Tracker

After each reply, it updates the character who spoke.

- **Stats:** trust, affection, respect, confidence, curiosity and tension. Small arrows show what the last reply changed. Drag a corner to correct one.
- **Mood map:** from unpleasant to pleasant, and from calm to intense, with a trail of earlier moods.
- **Read the story so far** fills in everyone in a story that has already begun.
- **Let moods shape the replies** gives the writer a short note about how the characters feel. Turn it off to only watch.
- **The six stats** can be different in each story. Change them in the story panel.

It asks your AI once more for each reply, which can cost money. Undo, other versions and branches bring the older moods back.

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
| `ai` | Ask your AI models, also for pictures and reading aloud. This can cost money |
| `library.read` | Read your presets, lorebooks, characters and personas |
| `library.write` | Change or delete your presets and lorebooks |
| `network` | Connect to specific listed sites (or a server you enter in its settings) |

:::caution[Data-leak warning]
If an addon can both read private data (`story.read`, `library.read` or AI tools) **and** reach outside (`network` or a custom frame), the install screen explicitly warns: *“This addon can send your story to other computers.”*
:::

## How the sandbox protects you

- **Isolated execution:** addon logic runs inside a closed-off sandboxed worker/iframe with no access to your page DOM, localStorage, database, or native bridges.
- **No access to API keys:** addons can never read your provider keys. Even if an addon stores its own secret (such as a key for a third-party image server), the app holds it encrypted and attaches it only to requests going to that exact host.
- **Safe message edits:** if an addon edits or deletes a message, the app keeps the original text so you can use **Put back the original** at any time.
- **Crash and hang recovery:** if an addon’s worker or full-screen takeover frame hangs or crashes, the app stops it cleanly without freezing your chat and gives you a button to disable or recover it.
- **Built-in spending limits:** by default, each addon is capped at **10 AI calls per turn**, **60 AI calls per hour**, **300,000 tokens per hour**, and **2,000 prompt tokens** per injection budget.

## Pictures, voice and choices

An addon with the `ai` permission can ask the app for a picture, to read a message aloud, or to pick between a few choices. The app does the work with the models you chose, and it counts against the addon’s spending limits. The addon never sees your keys.

Addons can no longer bring their own painters, picture writers, long-story memory or sync storage, because the app does those jobs itself. An older addon that did so is turned off, and the app says why. They can still add a source to **Discover**.

## One quick look for every addon

Addons that offer a quick summary, such as the moods in the **Mood Tracker**, share a single button above the message box on a computer, and one strip on a phone.

## Addon windows

On a computer, an addon’s window opens in the empty space beside your story. Drag it by its title to the other side, or drop it anywhere you like. Pull its lower corner to change its size. When there is little space, the story moves over, so words aren’t covered. A window you left open comes back with its story if the addon asks for that.

On a phone, addons share one strip above the message box. Swipe along it, or tap the dots, to move between them. Tap it to unfold an addon right there, and it folds away again when you start typing.

## Per-story controls

Open the right drawer inside any story. The **Story** tab has an **Addons** section above your notes, where you can:

- Turn individual story addons on or off for that story alone
- Adjust per-story addon settings (with a one-click reset back to defaults)
- Choose which addon, if any, takes over the chat stage
- Control whether an addon is allowed to auto-open floating windows during replies
