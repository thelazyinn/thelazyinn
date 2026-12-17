---
title: Writing a story
description: Openings, the story drawer, the message box, message menus, personas, and the small comforts that make a long session easier.
---

This page covers the parts of a story screen you will use every day. For installing the app and connecting an AI, start with [Getting started](/docs/guide/getting-started).

## Choose or write an opening

A new story starts with the character’s greeting. You can replace it before the first reply.

- **Write your own.** Type the opening you want, and choose which character speaks it.
- **Generate one.** The story’s own model writes an opening using the story’s preset and its control values, every character present, your active persona, and your enabled story notes. The point of view stays on the first AI character who is present, and it does not speak for the others.
- **Edit before you save.** Whatever is written or generated, you can change it first.

An opening is saved as one more swipe on the first message, so you can flip back to the greeting. This works on a story with no replies yet, or one that holds only the opening greeting.

## The story drawer

Open the right-hand drawer from inside a story.

- **Story** — the cast, your pinned notes, and the story’s addons in a folded section above the notes.
- **Preset** — the preset and its switches and sliders, for this story only.

Choosing an addon from the tray at the top closes the drawer so a docked addon panel is never hidden behind it. Addons that call `chat.openDrawer("addons")` still open the right place.

## The message box

- The box stays compact until you focus it or type. Then it opens to the full width above the buttons.
- **Take back** puts what you wrote back in the box, so you never lose typed text.
- **Write as me** asks the AI to suggest your next line. If it fails, the app shows you the error.
- **Latest** takes you back to the end of the story.
- Addons that have a quick look share **one button above Send**, so the box does not fill up with one button per addon.

## Message menus

On a touch screen, **press and hold** a message to open its menu. From there you can choose **Illustrate this moment** (see [Making pictures](/docs/guide/pictures)).

## Replies, thinking and tools

A reply is drawn in order. Words, the model’s thinking, and the results of tools each appear as their own piece, and new words fade in smoothly as they arrive. Dice rolls and tracker changes from addons show up in the chat as well.

## Personas

Create a new persona without leaving the story. **New persona** is in the menu on your avatar in the message box, in the cast section of the drawer, and in the new-story sheet.

## Vibration

Open **Settings → Appearance** and choose **Off**, **Subtle** or **Organic**.

- Taps follow the words as they appear, scaled to word length. Short words are skipped, and the taps stop when the reply ends.
- On the Android app they play as native taps. On the web, the app uses the browser’s vibration support, which only some devices have.

## Desktop and Library touches

- On macOS and Windows the title bar blends into the app instead of sitting above it.
- In **Library → Characters**, **Import**, **From pictures** and **New** live in one **+ New** menu, with a line explaining each.
- In **Discover**, switch between a poster **grid** and a **list**. The app remembers your choice.
- Icon-only buttons show a tooltip, and menus, sheets, tabs and dialogs animate quietly.
