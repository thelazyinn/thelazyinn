---
title: Getting started
description: Download or open The Lazy Inn, pick a starter story, and send your first message.
---

The Lazy Inn runs entirely on your device with no account, no cloud login, and no required server. Your stories, characters, presets, and API keys stay in local storage.

## Choose how to run it

| Platform | How to start | Notes |
| :--- | :--- | :--- |
| **Web (PWA)** | Open [web.thelazyinn.app](https://web.thelazyinn.app) | Runs in any modern browser. Installable as a PWA and updates automatically. |
| **macOS** | Download the Apple Silicon (`arm64`) or Intel (`x64`) `.dmg` from [/download](/download) | Drag **The LazyInn** into Applications. Currently unsigned—see [Troubleshooting](/docs/guide/troubleshooting#macos-says-the-app-is-damaged-or-unidentified) for first launch. |
| **Windows** | Download the `x64` installer from [/download](/download) | Standard installer. Supports in-app updates with restart-to-install from `v0.1.2` onward. |
| **Android** | Download the signed `.apk` from [/download](/download) | Install directly on Android. Supports in-app APK updates from `v0.1.2` onward. |
| **iPhone & iPad** | Add our source to AltStore or SideStore, from [/download](/download) | Needs a free Apple ID and a renewal every 7 days. See [The iPhone and iPad app](/docs/guide/iphone). |

## First launch

When you open The Lazy Inn for the first time, you can start right away without filling out a form:

1. **Connect an AI service** (or skip and connect one later in **Settings → Connections**). See [Connecting an AI service](/docs/guide/connecting-ai) or [Using a local model](/docs/guide/local-models).
2. **Pick a starter character** or open your **Library** to create or import your own characters, personas, lorebooks, and presets.
3. **Open a story and write.** You can keep a story as a simple one-on-one chat, add more characters for a group scene, or switch reading styles (**Bubbles**, **Novel**, or **Tavern Script**) in **Settings → Appearance**.

## Where things live in the app

- **Stories** — your open and archived conversations, branching swipes, and per-story controls (open the right drawer inside any story: the **Story** tab holds the cast, addons, and notes, and the **Preset** tab holds the preset’s controls). See [Writing a story](/docs/guide/writing-a-story).
- **Library** — Characters, Personas, Presets, and Lorebooks. Everything can be created, edited, imported, and exported as plain files. In **Characters**, one **+ New** menu holds **Import**, **From pictures**, and **New**.
- **Discover** — starter characters, looks, presets, lorebooks, and addons you can preview and install with one click, as a poster grid or a list.
- **Addons** — manage the bundled **Mood Tracker** and any addons you install from a `.zip` file or GitHub link.
- **Settings** — [Connections](/docs/guide/connecting-ai), [Models](/docs/guide/models) for every job, Writing with your saved texts, [Usage](/docs/guide/usage), [Appearance](/docs/guide/appearance), [Backup](/docs/guide/backups-and-devices), and This app, with notifications and updates.

The small **ⓘ** beside a section opens its page in this guide.

## Going further

- [Writing a story](/docs/guide/writing-a-story) — write or generate your own opening, and learn the drawer and message box.
- [Making pictures](/docs/guide/pictures) — illustrate a moment, paint portraits, or start a character from pictures.
- [Reading aloud](/docs/guide/reading-aloud) and [Dictation](/docs/guide/dictation) — listen to your stories, and speak your messages.
- [Tidying and rewriting cards](/docs/guide/importing-cards-and-presets#tidy-up-a-card) — clean up imported cards and rewrite a single field.

## Updating the app

- **Web:** updates automatically in the background via the service worker and prompts to reload when a new version is ready.
- **Desktop & Android:** open **Settings → About** (or **Settings → App**) and select **Check for updates**.
  - On **Windows**, the update downloads inside the app and installs when you click **Restart to install**.
  - On **macOS**, the matching `.dmg` downloads inside the app, verifies its SHA-256 checksum against `SHA256SUMS.txt`, and opens ready to drag into Applications.
  - On **Android**, the signed `.apk` downloads inside the app, verifies its SHA-256 checksum, and opens Android’s native **Update app?** prompt.
- **iPhone & iPad:** update in AltStore or SideStore.
