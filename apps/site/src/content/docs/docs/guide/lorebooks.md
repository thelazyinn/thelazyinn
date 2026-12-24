---
title: Lorebooks
description: Give the AI facts about your world, only when they come up.
---

A lorebook holds facts about your world: places, people, customs, secrets. An entry joins the story when one of its keywords appears, so a big world doesn’t fill the AI’s memory.

## Quick start

1. Open **Library → Lorebooks** and make a new one.
2. Add an entry: a **name**, **keywords** such as `lighthouse, Osk`, and the **text** the AI should know.
3. Under **Where it is used**, choose every story, certain characters, or certain stories.
4. Write in the story. When a keyword comes up, the entry is added.

To check, open the story’s [side panel](/docs/guide/story-panel) and look under **Lorebooks**: it lists what the next reply gets, and why.

## Entries

- **Always on** adds the entry to every reply, whatever the keywords.
- **Second keywords** make it stricter: one of these must appear too.
- **Match capital letters** tells “Rose” from “rose”.
- **Keywords are patterns** reads each keyword as a regular expression.
- **Priority** decides who goes first when there isn’t room for everything.
- **Where it goes** places the text in what the AI reads. The usual place is fine for most entries.

## For all lorebooks

At the top of **Library → Lorebooks**:

- **Use lorebooks in stories** turns them all on or off. One story can turn them off for itself in its side panel.
- **Messages to search** is how many of the latest messages are searched for keywords, from 0 to 50. A lorebook can set its own number, and a size limit.
- **Match whole words only** keeps “art” from matching “party”.

## Tips

- Keep entries short, and about one thing.
- Write facts, not instructions.
- Choose keywords people really say. A nickname is a good second one.

Lorebooks from SillyTavern and those inside character cards can be [imported](/docs/guide/importing-cards-and-presets#lorebooks).
