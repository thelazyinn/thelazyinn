---
title: Upgrading addons from 0.3 to 0.4
description: What SDK 0.4.0 adds, and why addons written for 0.3 keep working.
---

> **Applies to:** `@thelazyinn/sdk` `0.4.0`

SDK `0.4.0` only adds. An addon with `"sdkVersion": "^0.3.0"` still installs and runs, and you don't have to change anything.

> **Later change:** SDK `0.5.0` takes the `image` slot out again. See [Upgrading from 0.4 to 0.5](/docs/addons/upgrading-to-0-5).

## What's new

- **The `image` slot.** Add `"image"` to `slots` in `manifest.json` (the list may now hold up to four entries, alongside `memory`, `catalog`, and `sync`) and register providers:
  - `inn.slots.pictureWriter({ id, name, write(scene) })` turns a story scene into a picture request. It needs `story.read`.
  - `inn.slots.painter({ id, name, maxReferences?, paint(request) })` makes the picture and returns a `Picture` from `inn.pictures.add`. It gets reference pictures (portraits of the people in the scene) only with `library.read`.
- **New types:** `PictureScene`, `PicturePerson`, `PictureRequest`, `PictureWriterProvider`, `PainterProvider` and `PictureSize`.
- **`inn.pictures.bytes`** can now read character and persona pictures for an addon with `library.read`, so a painter can read its references. Other pictures still need `story.read`.

Your providers are added to the lists in **Settings → Pictures** (gone since `0.5.0`); the user chooses between them and the app's own. They don't replace the built-in writer or painters.

## To use it

1. Bump `"sdkVersion": "^0.4.0"` and add `"slots": ["image"]`.
2. Ask for `story.read` if you register a writer, `network` and your `hosts` if a painter calls a service, and `library.read` if a painter uses references.
3. See the [examples cookbook](/docs/addons/examples) for a writer and a painter.
