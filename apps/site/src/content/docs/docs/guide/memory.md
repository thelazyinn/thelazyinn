---
title: The AI’s memory
description: How the app remembers long stories, how to see and change what it remembers, and what it costs.
---

The AI reads the story again for each reply, and it can only read so much. When a story grows past that, the app writes down its oldest part as chapters and single memories. The AI gets those in place of the old messages. Nothing is deleted: you still see every message.

This is on for all stories, old ones too.

## Quick start

1. Choose a cheap **Helper model** in [Settings → Models](/docs/guide/models). It writes the memories.
2. Write your story. While it still fits, nothing changes.
3. Press the small ring in the message box to see how full the memory is and **What it remembers**.
4. Pin the memories that matter most.

## What it remembers

- **What happened** is a list of chapters. Press one to read its recap.
- **Memories** are single facts. The AI gets the ones that fit the moment. Pinned ones come first, and are sent every time there is room.

You can pin, change or forget each memory, or add one yourself. **From the story** shows the words it came from. When the story changes something, the older memory is marked **No longer true**.

The AI can miss a detail or get one wrong, so have a look now and then. What you change, pin or forget stays that way.

## While you write

- The newest messages are normally still read word for word.
- Memories are written after a reply, so you can keep writing. If a story is already far too long, the next reply waits and shows how far it is. **Stop** works as always.
- If you change an old message, the memories that came from those words are hidden at once. The next reply waits a moment while that chapter is written again.
- Each branch has its own memory. When you go back to another version, the AI doesn’t know what happened in the one you left.

## What it costs

Writing memories sends the old part of the story to a model, in pieces. Each part is normally written once.

- With a **Helper model**, the app starts by itself. If it would cost a dollar or more at once, it asks first. It can only do that when it knows the model’s price.
- Without one, the app shows the cost if it knows it, and asks before the story’s own model does it. After you say yes, it doesn’t ask again for small amounts.
- To use another model, choose it at **Writing memories** in **Settings → Models**.
- When there are more memories than fit, the helper model is also asked where to look before a reply.

[Usage](/docs/guide/usage) lists these as **Writing memories** and **Finding memories**. The parts of the story go to the service of the model you chose, just as they do for a reply.

## If the ring needs your help

Press it. The app is asking about the cost, or something went wrong and it says what. You can try again or choose another model there.

## Memory limit

The AI reads up to 100,000 tokens, or less if the model can’t hold that much. You can set another **Memory limit** for one story under **Size and settings**, or for a model in **Settings → Models**. A smaller limit makes each reply cheaper, but more of the story is remembered instead of read word for word.

## Choosing where the AI starts reading

Open a message’s menu and choose **Start the AI’s memory here**. Nothing before it is read or remembered. This is useful when a new chapter begins and the past doesn’t matter.

## Turning it off

- **For all stories:** turn off **Remember long stories** in **Settings → Models**.
- **For one story:** press the ring, open **Size and settings**, and set **When this story grows too long** to **Don’t remember it**.

Without it, a story that no longer fits needs a higher limit, or you can turn on **Leave out the oldest messages by itself**.

## Notes and lorebooks

- **Notes** in the [side panel](/docs/guide/story-panel) are read with every message. Use them for what must never be forgotten.
- **[Lorebooks](/docs/guide/lorebooks)** bring back facts about your world when they come up.
- **See what the AI was sent** shows exactly what it read for the last reply.
