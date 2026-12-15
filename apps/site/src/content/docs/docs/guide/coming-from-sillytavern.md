---
title: Coming from SillyTavern
description: What moves over cleanly from SillyTavern—characters, lorebooks, and presets—and what does not.
---

If you already have a library built up in SillyTavern, most of your creative material moves over directly. Here is the honest breakdown of what imports cleanly and what stays behind.

## What moves over

| Item | How to move it | Notes |
| :--- | :--- | :--- |
| **Character cards (PNG / JSON)** | **Library → Characters → Import** | Supports V1, V2 (`chara_card_v2`), and V3 (`chara_card_v3`). Preserves portrait, alternate greetings, tags, system prompt, post-history instructions, and unknown extension fields. |
| **Embedded character lorebooks** | Imported automatically with the card | Extracted into **Library → Lorebooks** and linked to that character automatically. |
| **Standalone World Info / Lorebooks** | **Library → Lorebooks → Import** | Supports primary/secondary keys, selective matching, constant entries, case sensitivity, regex, priority, scan depth, token budget, and recursive scanning. |
| **Prompt presets (SillyTavern / NemoEngine)** | **Addons → Preset Smith** | The Lazy Inn uses its own structured preset format (`lazyinn-preset/v1`) with real UI toggles and sliders. Use the bundled **Preset Smith** addon to convert a SillyTavern or NemoEngine preset into a validated Lazy Inn preset. |
| **API keys & local servers** | **Settings → Connections** | Re-enter your OpenRouter, OpenAI, Anthropic, Gemini, DeepSeek, Ollama, LM Studio, or KoboldCpp connection once. |

## What does not move over

- **Existing SillyTavern chat logs (`.jsonl`):** SillyTavern chat history files are not imported. You can start fresh stories with your imported cards, or copy a recap into a story’s **Notes** or opening message.
- **SillyTavern extensions:** SillyTavern extensions run directly inside the browser DOM and cannot run in The Lazy Inn’s sandbox. Look for equivalents in **Addons** / **Discover**, or build your own with `@thelazyinn/sdk`.
- **Personas as a bulk export:** Recreate your user personas quickly in **Library → Personas** (name, nickname, portrait, description).

## Key differences to expect

- **No Node server required:** The Lazy Inn runs as a standalone desktop app, Android app, or static browser PWA—nothing to keep running in a terminal.
- **Calm by default, modular when you want it:** Out of the box you get a focused writing space; dice, trackers, custom layouts, and visual-novel stages are opt-in addons you can toggle per story.
- **Typed tools instead of regex scraping:** Addons like **RPG Dice & Trackers** use structured tool calls and branching story state, so swiping or undoing a message rolls back HP and inventory automatically.
