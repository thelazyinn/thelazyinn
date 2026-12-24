---
title: Upgrading addons from 0.4 to 0.5
description: What SDK 0.5.0 takes out, what it adds, and how to update an addon.
---

> **Applies to:** `@thelazyinn/sdk` `0.5.0`

The app now does more itself: pictures, reading aloud, dictation, lorebooks, preset import and sync storage. Addons add what the app doesn't have, and can no longer replace what it does.

If your addon uses nothing from the table below, it keeps working and you don't have to change anything. The app accepts `^0.3.0`, `^0.4.0` and `^0.5.0`.

## What was taken out

| Taken out | Do this instead |
| :--- | :--- |
| `inn.change.prompt` | Add text with `inn.prompt.inject`, or shape the preset with `inn.preset.extend`. |
| `inn.change.tools`, `toolCall`, `toolResult`, and `othersMayChange` on a tool | Change your own tool in its own `isEnabled` and `execute`. Offer other addons a value or an action with `inn.shared`. |
| The `memory` slot | Inject a summary at `beforeHistory` with `inn.prompt.inject`, and update it in `inn.change.afterReply`. |
| The `image` slot (`pictureWriter`, `painter`) and its types | Ask the app for a picture with `inn.ai.picture`. A new picture service belongs in the app: see "Adding an AI service" in [CONTRIBUTING.md](https://github.com/thelazyinn/thelazyinn/blob/main/CONTRIBUTING.md). |
| The `sync` slot and its types | A new storage service belongs in the app too. |

`catalog` is the only slot left.

An older addon that asks for a removed slot can't be installed. If it was already installed, it stays in the list, turned off, and the app says why. An addon that calls a removed hook fails to start with an error that names it.

## What's new

- **`inn.ai.decide(request)`** lets a small, fast model pick between fixed options. Each answer is one of your options or `null`.
- **`inn.ai.picture(request?)`** illustrates a message of the open story with the user's picture model.
- **`inn.ai.readAloud(messageId?)`** reads a message of the open story with the user's voice.
- **`matureContent`** is a new flag for preset conditions (`isGroupChat` and `hasTools` were there before). It is false whenever someone in the story reads as under 18 or hasn't been checked for age yet, whatever the user has set.
- **`isVoiceMode`** is another new flag for preset conditions. It is true while the person talks with the characters out loud, where replies are short and only spoken. Hide sections about length and narration then.

All three calls need the `ai` permission and count towards its limits. A picture counts as 30,000 tokens, and reading aloud as 5 for each letter.

## To update

1. Set `"sdkVersion": "^0.5.0"` and remove `memory`, `image` and `sync` from `slots`.
2. Replace the removed calls as in the table.
3. See the [examples cookbook](/docs/addons/examples) for `decide`, `picture` and `readAloud`.
