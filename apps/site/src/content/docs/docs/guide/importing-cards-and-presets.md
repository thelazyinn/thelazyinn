---
title: Importing characters, lorebooks, and presets
description: Bring in V1, V2, and V3 character cards, standalone lorebooks, presets, and looks.
---

Everything in your **Library** uses portable file formats you can import, edit, and export cleanly.

## Character cards

Open **Library → Characters** and choose **+ New → Import** to bring in one or more character files. The same menu has **From pictures** (see [Making pictures](/docs/guide/pictures#start-a-character-from-pictures)) and **New** for a blank card.

### Supported formats

- **Character Card V2** (`chara_card_v2`) — `.png` (embedded `chara` text chunk) or `.json`
- **Character Card V3** (`chara_card_v3`) — `.png` (embedded `ccv3` or `chara` chunk) or `.json`
- **Character Card V1** — flat `.json` cards, automatically upgraded to V2 structure on import

### What is preserved on import

- Portrait image (when imported from a `.png`), name, nickname, description, personality, scenario, example dialogue, system prompt, post-history instructions, tags, and alternate greetings.
- **Embedded lorebooks (`character_book`):** if a card carries its own world info, The Lazy Inn automatically extracts it into **Library → Lorebooks** and links it to that character.
- **Unknown extension fields:** extra fields from other frontends are preserved on the card so exporting back to PNG or JSON does not strip them.

When viewing a character, you can preview `{{char}}` and `{{user}}` substitutions and swipe through all alternate greetings before starting a story.

### Tidy up a card

Cards from other places often have a tagline or a premise stuffed into the name, or an old premise sitting apart from the scenario. Open a character and choose **Tidy up** (also in the `…` menu as **Tidy up card**) to clean it.

- The app cleans what it can without a model, then uses your helper model for the rest. It puts the character’s real name in the name field, and folds an old premise into the scenario.
- **Greetings are only rewritten if you opt in.** An existing system prompt or post-history instruction is flagged, with a switch to clear it, and is never rewritten for you.
- The choices (rewriting the greeting, clearing a system prompt) are switches in the cleanup sheet.

A tidied card gets a small **Tidied for The Lazy Inn** badge. It is kept in the card’s extension data, so it stays through edits and through PNG and JSON export, and other apps ignore it. Cards made with **From pictures**, and the starter cards, are marked automatically. The **Tidy up** button disappears once a card is tidied.

### Rewrite one field

Next to the **Description**, **Looks**, **Scenario**, **Personality**, and **Example dialogue** headings on a character page there is a small wand. It rewrites only that field using your helper model.

- Edit the result in the sheet, and use **Show original** to compare.
- Choose **Apply** to replace the field, or **Save as copy** to keep the original untouched.
- For **Scenario**, **Also update opening greeting to match** changes the first greeting to fit the new scenario.

### Pictures inside cards

Many cards put pictures in their text. The Lazy Inn shows them, but only when you let it.

- A picture on a character page, a Discover detail page, or a story’s opening greeting first shows a placeholder with the host it would load from. Tap it to load it, and tap again to enlarge it. If it fails, you get **Retry** and **Open link**.
- Only `https` pictures are shown. The app understands the common ways cards write them, including linked pictures, `<img>` tags, and `[img]` tags, and ignores everything else.
- Loading a picture contacts that host, so it is off by default. To load them automatically, turn on **Settings → This app → Content**. The app does not send a referrer.
- Pictures never load in addon pages, tool results, or the AI’s later replies.

## Lorebooks

Open **Library → Lorebooks** to create or import standalone lorebooks (`.json`).

- Attach a lorebook to a **specific character**, to a **specific story**, or mark it **global** so it applies to every story.
- Entries support primary keys, secondary/selective keys, case sensitivity, constant (always-on) entries, regex matching, insertion priority, scan depth, token budgets, and recursive scanning.
- Lorebooks are powered by the bundled **Lorebooks** addon—make sure it is enabled in the **Addons** tab if entries are not triggering.

## Presets

Presets control prompt structure, writing style, and interactive toggles/sliders in your story drawer.

- Open **Library → Presets** to browse built-in presets, import a `lazyinn-preset/v1` `.json` file, or create your own.
- The bundled **Preset Smith** addon can help you draft and validate new presets from plain descriptions.
- Inside any story, open the right drawer and choose the **Preset** tab to switch presets or adjust that preset’s controls for that story alone.

## Looks (themes)

The Lazy Inn ships with eight built-in looks (with both dark and light modes inside the app). You can also customize any colour in **Settings → Appearance** or import and export looks from **Library → Looks**.

A theme **look** is different from a character’s **Looks** field. The field is a short description of what a character looks like, used when you [make pictures](/docs/guide/pictures).

## Mature content filter

Cards tagged as mature are hidden in **Library** and **Discover** by default until you turn on **Show mature content** in **Settings → App**.
