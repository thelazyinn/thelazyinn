---
title: The AI’s memory
description: How the app remembers long stories, how to see and change what it remembers, and what it costs.
---

The AI reads the story again for each reply, and it can only read so much. When a story grows past that, the app writes down its oldest part as chapters and single memories. The AI gets those in place of the old messages. Nothing is deleted: you still see every message.

This is on for all stories, old ones too.

## Quick start

1. Choose a cheap **Helper model** in [Settings → Models](/docs/guide/models). It writes the memories.
2. Write your story. While it still fits, nothing changes.
3. Press the small ring in the message box. It opens **Memory** in the side panel, with how full it is and **What it remembers**.
4. Pin the memories that matter most.

## What it remembers

- **What happened** is a list of chapters. Press one to read its recap.
- **Memories** are single facts. The AI gets the ones that fit the moment. Pinned ones come first, and are sent every time there is room.

You can pin, change or forget each memory, or add one yourself. **From the story** shows the words it came from. When the story changes something, the older memory is marked **No longer true**. If that is wrong, change it: what you write yourself counts as true again.

The AI can miss a detail or get one wrong, so have a look now and then. What you change, pin or forget stays that way, on your other devices too. If you delete a message, its memories go with it, except the ones you changed yourself.

## While you write

- The newest messages are normally still read word for word.
- Memories are written after a reply, so you can keep writing. If a story is already far too long, the next reply waits and shows how far it is. **Stop** ends that writing too, and what is already written is kept.
- If you change an old message, the memories that came from those words are hidden at once. The next reply waits a moment while that chapter is written again.
- Each branch has its own memory. When you go back to another version, the AI doesn’t know what happened in the one you left.

## What it costs

Writing memories sends the old part of the story to a model, in pieces. Each part is normally written once.

- With a **Helper model**, the app starts by itself. If it would cost a dollar or more at once, it asks first, and it asks again if you pick another model or the price goes up. It can only do that when it knows the model’s price.
- Without one, the app shows the cost if it knows it, and asks before the story’s own model does it. After you say yes, it doesn’t ask again for small amounts.
- To use another model, choose it at **Writing memories** in **Settings → Models**.
- When there are more memories than fit, the helper model is also asked where to look before a reply.

[Usage](/docs/guide/usage) lists these as **Writing memories** and **Finding memories**. The parts of the story go to the service of the model you chose, just as they do for a reply.

## If the ring needs your help

Press it. The app is asking about the cost, or something went wrong and it says what. You can try again or choose another model there.

## Memory limit

The AI reads up to 100,000 tokens, or less if the model can’t hold that much. You can set another **Memory limit** for one story under **Memory** in its side panel, or for a model in **Settings → Models**. A smaller limit makes each reply cheaper, but more of the story is remembered instead of read word for word.

## Choosing where the AI starts reading

Open a message’s menu and choose **Start the AI’s memory here**. Nothing before it is read or remembered. This is useful when a new chapter begins and the past doesn’t matter.

## Turning it off

- **For all stories:** turn off **Remember long stories** in **Settings → Writing**.
- **For one story:** press the ring, and under **Size** set **When this story grows too long** to **Don’t remember it**.

Without it, a story that no longer fits needs a higher limit, or you can turn on **Leave out the oldest messages by itself**.

## Notes and lorebooks

- **Notes**, under **Memory** in the [side panel](/docs/guide/story-panel) are read with every message. Use them for what must never be forgotten.
- **[Lorebooks](/docs/guide/lorebooks)** bring back facts about your world when they come up.
- **See what the AI was sent** shows exactly what it read for the last reply.

## How it compares with other kinds of memory

Before building this, we tested its design against other ways to remember. We took a story of 600 messages and asked about 40 small things from it, such as a nickname said once or a key that had moved. We also asked about 8 things that never happened, to see whether the character would play along. Every way got the same recent messages and was asked three times.

| Kind of memory | More room | Less room | Not fooled |
| --- | --- | --- | --- |
| **This design, with a helper model** | **88%** | **81%** | **100%** |
| This design, without one | 85% | 60% | 96% |
| Chapters only | 82% | 62% | 92% |
| Chapters and a search | 76% | 77% | 54% |
| Chosen sentences and a search | 72% | 70% | 83% |
| The whole story, sent every time | 70% | – | 71% |
| One running summary | 42% | 31% | 71% |
| Notes the AI keeps condensing | 41% | 14% | 88% |
| Older messages left out | 9% | – | 83% |

The first two numbers are how many of the 40 were right. “More room” is about 6,000 words of memory, and “less room” about 3,000. At its usual limit, the app is closer to the first. **Not fooled** is how often the character didn’t play along with what never happened, with more room.

What makes the difference:

- **It isn’t a summary of a summary.** A running summary is rewritten again and again, and small details fade each time. Here each chapter is written from your original messages.
- **The right facts come at the right time.** Even with the whole story in front of it, an AI overlooks things. The app puts the facts that fit next to your new message.
- **It knows what changed.** Later facts mark the older ones as no longer true, so a key that moved isn’t back in its old place.
- **It costs less than sending everything.** In our test each reply read about 17,000 tokens, against 105,000 for the whole story.

How far to trust this:

- It was one story in English, written by an AI for this test, and one small model (DeepSeek V4.1 Flash) wrote the memories, answered and graded. Your stories and models will differ.
- We tested the design before it was built into the app, and haven’t repeated the test with the finished app yet.
- We compared kinds of memory, not other apps.
- The lead over running summaries, condensed notes and the whole story is clear. Over the others it is smaller: with more room, the lead over chapters alone could be luck. With less room, so could the lead over the two with a search.
