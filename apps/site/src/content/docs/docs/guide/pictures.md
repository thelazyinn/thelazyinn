---
title: Making pictures
description: Illustrate a story moment, paint character and persona portraits, start a character from pictures, and let the story AI add a picture now and then.
---

The Lazy Inn can make pictures, but only when you ask. Nothing is painted until you set up a painter and choose to make one. The picture is made by a service you connect with your own key, so any cost goes to that service, never to us.

## How a picture is made

Every picture takes two steps:

1. **A scene writer** turns the story into a description of the picture. The built-in writer reads the whole story, the people’s descriptions and **Looks**, and your pinned notes.
2. **A painter** makes the picture from that description.

The built-in painters work with any **OpenAI-style images API** (`gpt-image`, DALL·E, or a compatible server) and with **Gemini image models**. Where the model accepts them, the pictures of the characters and personas in the scene go along as references, so faces stay recognisable.

Addons can add more writers and painters to the lists you choose from. They never replace the built-in ones. See [Upgrading addons from 0.3 to 0.4](/docs/addons/upgrading-to-0-4).

## Set it up

Open **Settings → Pictures**.

- **Painter** — pick the model that paints. It is chosen with the same model picker used elsewhere, from the connections you already have.
- **Scene writer** — pick the model that writes the description. If you leave it alone, the app uses your helper model, then your main model. If you delete a connection, a writer or painter that used it is cleared.
- **Try it** — makes a test picture, so you can check the connection before a story depends on it.

If no painter is set, the portrait sheet links you to **Settings → Pictures** instead of failing silently.

## Illustrate a moment

Open the menu on any message and choose **Illustrate this moment**.

1. A slot opens under the message. While the description is written, a soft mosaic made from the people’s pictures moves in it.
2. The description appears with a short countdown. Let it run, or **Pause** it to change the description, the things to leave out, the references, and the shape of the picture. Closing the sheet keeps the picture paused under the message, with **Edit** and **Paint now**.
3. The mosaic dissolves into the finished picture.

Pictures in the story are limited to about half the screen. Open one to see it larger, **Make another**, **Save** it, or **Remove** it. If you delete a message while its picture is still being made, the picture is thrown away rather than stored.

## Portraits and Looks

Characters and personas have a **Looks** field: what they look like, in plain words. The picture writer reads it, and it shows on the character page.

- **Draft from description** fills in Looks from the rest of the card.
- **Make a portrait** paints a portrait from the card, and you can use one as the character’s picture. This works before the character is saved.
- The first time you illustrate a story, the app offers to fill in any Looks that are missing.

## Start a character from pictures

Open **Library → Characters → + New → From pictures**.

1. Add up to four pictures, a name, a few words about the character, and the setting.
2. A model that can see pictures fills in the card.
3. The editor opens with the card filled in but **not saved**. Use one of your pictures as the character picture, or paint a new one from them, then save.

Cards made this way are marked **Tidied for The Lazy Inn**. See [Tidying and rewriting cards](/docs/guide/importing-cards-and-presets#tidy-up-a-card).

## Let the story AI make pictures

Each story has its own switch for pictures made by the story AI. It is **off by default**. When it is on, the story AI is offered a `make_picture` tool and may use it now and then.

- The picture is made after the reply is saved, so it never holds the reply up.
- Pictures are never sent back to the story AI. It cannot see what it made.

## Size, privacy and cost

- Painted pictures are stored as **WebP**, and pictures sent to a model as references are sent as **JPEG**, so they stay small.
- A picture a provider returns as a link must be on a public `https` address, and no key is sent when it is downloaded.
- Downloads are capped at 40 MB.
- Picture requests count in your usage tracking. Painting is billed by your provider, so check their prices before you turn on AI pictures.
- Pictures are included in your [backup](/docs/guide/backups-and-devices).
