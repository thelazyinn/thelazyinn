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
- Entries keep their keywords, second keywords, priority, limits and patterns.
- See [Lorebooks](/docs/guide/lorebooks) for how to write and use them.

## Presets

- Open **Library → Presets** to browse built-in presets, or import one. A SillyTavern or NemoEngine preset is turned into a Lazy Inn preset as it comes in, and the app tells you what it couldn’t bring along.
- **Tidy up with AI**, in a preset’s `…` menu, sorts a messy preset’s switches into a few clear groups with plain names. You get a copy, and the original stays as it is.
- See [Presets](/docs/guide/presets) for what they do and how to change them.

## Looks (themes)

The Lazy Inn ships with eight built-in looks (with both dark and light modes inside the app). In **Settings → Appearance** you can copy one, change its colours, and save it as a file. See [Appearance](/docs/guide/appearance).

A theme **look** is different from a character’s **Looks** field. The field is a short description of what a character looks like, used when you [make pictures](/docs/guide/pictures).

## NSFW cards

When you add or edit a character, a small model reads the card and notes two things: whether it is NSFW, and whether anyone in it is under 18. It uses your decision model, or else your helper model, or else your main model. Personas are checked for age only.

- While **Mature (NSFW) content** is off in **Settings → This app**, NSFW cards in **Library** are blurred and don’t open, and cards tagged as NSFW are hidden in **Discover**.
- **Library** gets **NSFW** and **Not NSFW** filters once you have both kinds.
- A tag such as **NSFW** or **18+** on the card always counts. If the check misses a card, add the tag yourself.
- Cards you had before, and cards that arrive through sync, are read on their own only if you have a decision model. Without one, a card is read when you edit it or, with mature content on, when a story with it needs the answer.
- With only a main model, it reads every card you import. That is one small request per card, or a few for a very long one.
- To stop the checks, turn off **Check cards for NSFW and age** in **Settings → Writing**. Sexual scenes then stay off in stories with anyone who hasn't been checked.
