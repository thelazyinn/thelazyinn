---
title: Importing characters, lorebooks, and presets
description: Bring in V1, V2, and V3 character cards, standalone lorebooks, presets, and looks.
---

Everything in your **Library** uses portable file formats you can import, edit, and export cleanly.

## Character cards

Open **Library → Characters** and select **Import** to bring in one or more character files.

### Supported formats

- **Character Card V2** (`chara_card_v2`) — `.png` (embedded `chara` text chunk) or `.json`
- **Character Card V3** (`chara_card_v3`) — `.png` (embedded `ccv3` or `chara` chunk) or `.json`
- **Character Card V1** — flat `.json` cards, automatically upgraded to V2 structure on import

### What is preserved on import

- Portrait image (when imported from a `.png`), name, nickname, description, personality, scenario, example dialogue, system prompt, post-history instructions, tags, and alternate greetings.
- **Embedded lorebooks (`character_book`):** if a card carries its own world info, The Lazy Inn automatically extracts it into **Library → Lorebooks** and links it to that character.
- **Unknown extension fields:** extra fields from other frontends are preserved on the card so exporting back to PNG or JSON does not strip them.

When viewing a character, you can preview `{{char}}` and `{{user}}` substitutions and swipe through all alternate greetings before starting a story.

## Lorebooks

Open **Library → Lorebooks** to create or import standalone lorebooks (`.json`).

- Attach a lorebook to a **specific character**, to a **specific story**, or mark it **global** so it applies to every story.
- Entries support primary keys, secondary/selective keys, case sensitivity, constant (always-on) entries, regex matching, insertion priority, scan depth, token budgets, and recursive scanning.
- Lorebooks are powered by the bundled **Lorebooks** addon—make sure it is enabled in the **Addons** tab if entries are not triggering.

## Presets

Presets control prompt structure, writing style, and interactive toggles/sliders in your story drawer.

- Open **Library → Presets** to browse built-in presets, import a `lazyinn-preset/v1` `.json` file, or create your own.
- The bundled **Preset Smith** addon can help you draft and validate new presets from plain descriptions.
- Inside any story, open the right drawer to switch presets or adjust that preset’s controls for that story alone.

## Looks (themes)

The Lazy Inn ships with eight built-in looks (with both dark and light modes inside the app). You can also customize any colour in **Settings → Appearance** or import and export looks from **Library → Looks**.

## Mature content filter

Cards tagged as mature are hidden in **Library** and **Discover** by default until you turn on **Show mature content** in **Settings → App**.
