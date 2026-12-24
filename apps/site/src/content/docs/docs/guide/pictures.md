---
title: Making pictures
description: Illustrate a story moment, paint character and persona portraits, start a character from pictures, and let the story AI add a picture now and then.
---

The Lazy Inn can make pictures, but only when you ask. Nothing is painted until you set up a painter and choose to make one. The picture is made by a service you connect with your own key, so any cost goes to that service, never to us.

## Quick start

1. Connect a service that makes pictures, such as **OpenRouter**, **NanoGPT** or **Google Gemini**.
2. Open **Settings → Models → Pictures** and choose who does the **Painting**. Press **Paint a test picture** if you like.
3. In a story, open a message’s menu and choose **Illustrate this moment**.

## How a picture is made

Every picture takes two steps:

1. **A helper describes it.** It reads the story, the people’s **Looks** and your pinned notes, and works out what is true right now, such as a torn cloak or a wet coat. What the story says wins over what a card says.
2. **A painter makes it** from that description.

Painters want very different things, so the app writes for the one you chose:

- **Models that follow instructions**, such as Nano Banana, GPT Image and FLUX.2, get portraits of the people in the scene and a short description. The portraits show who they are, and the words say what is happening.
- **Models that read sentences** get a fuller description with everyone’s looks in it.
- **Models that read tags**, such as Illustrious, Pony and Animagine, get tags in the order they were taught, and a list of things to leave out.

## Set it up

Open **Settings → Models → Pictures**.

- **Painting** — pick the model that paints. The list only shows models that make pictures. OpenRouter, NanoGPT, OpenAI, Google Gemini, Together, xAI and ComfyUI have them, and so can a server of your own.
- **Describing pictures**, under **Small jobs** — the model that writes the description. Without one, the app uses your helper model.
- **Paint a test picture** checks the connection before a story depends on it. It may cost a little.

- **What kind of model is this?** decides how descriptions are written: instructions with portraits, plain sentences, or tags. The app guesses from the model’s name, and you can change it. If pictures come out odd, try another kind.
- **Usual shape**, **Style** and **How often the AI adds one** are for every story.

For a server of your own you can also set what to always leave out, and the sizes.

A story can have its own style, and its own answer to how often, under **Pictures** in its [side panel](/docs/guide/story-panel). That way one story can be watercolour and another a film still.

### ComfyUI

:::note
ComfyUI is built from its documentation and hasn’t been tried with a real ComfyUI yet. If something doesn’t work, please [open an issue](https://github.com/thelazyinn/thelazyinn/issues).
:::

Connect **ComfyUI** in **Settings → Connections** to paint on your own computer. Choose a model and the app uses a simple workflow, or bring your own: in ComfyUI choose **Export (API)**, then **Add a workflow** in the app. It finds the places for the description, the size and the portraits. If it can’t, write `{{prompt}}` and `{{leaveOut}}` in the workflow where they belong.

## Illustrate a moment

Open the menu on any message and choose **Illustrate this moment**.

1. A slot opens under the message. While the description is written, a soft mosaic made from the people’s pictures moves in it.
2. The description appears with a short countdown. Let it run, or **Pause** it to change the description, the things to leave out, the references, and the shape of the picture. Closing the sheet keeps the picture paused under the message, with **Edit** and **Paint now**.
3. The mosaic dissolves into the finished picture.

Pictures in the story are limited to about half the screen. Open one to see it larger, read the **Description** it was painted from, **Make another**, **Save** it, or **Remove** it. If you delete a message while its picture is still being made, the picture is thrown away rather than stored.

## Portraits and Looks

Characters and personas have two fields for pictures. **Looks** is what stays the same: age, build, face, hair and eyes. **Usually wears** is their outfit until the story says they wear something else. Keeping them apart lets a picture change the clothes and keep the face.

- **Draft from description** fills in both from the rest of the card.
- **Make a portrait** paints a portrait from the card, and you can use one as the character’s picture. This works before the character is saved.
- The first time you illustrate a story, the app offers to fill in any Looks that are missing.

## Start a character from pictures

Open **Library → Characters → + New → From pictures**.

1. Add up to four pictures, a name, a few words about the character, and the setting.
2. A model that can see pictures fills in the card.
3. The editor opens with the card filled in but **not saved**. Use one of your pictures as the character picture, or paint a new one from them, then save.

Cards made this way are marked **Tidied for The Lazy Inn**. See [Tidying and rewriting cards](/docs/guide/importing-cards-and-presets#tidy-up-a-card).

## Let the story AI make pictures

Each story has its own choice, under **Pictures** in its [side panel](/docs/guide/story-panel). It starts at **Never**.

- After a reply, a small model decides whether the moment deserves a picture. You choose rarely, sometimes or often, for all stories or for one.
- The picture is made after the reply is saved, so it never holds the reply up.
- Pictures are never sent back to the story AI. It cannot see what it made.

## Size, privacy and cost

- Painted pictures are stored as **WebP**, and pictures sent to a model as references are sent as **JPEG**, so they stay small.
- A picture a provider returns as a link must be on a public `https` address, and no key is sent when it is downloaded.
- Downloads are capped at 40 MB.
- Picture requests count in your usage tracking. Painting is billed by your provider, so check their prices before you turn on AI pictures.
- Pictures are included in your [backup](/docs/guide/backups-and-devices).
