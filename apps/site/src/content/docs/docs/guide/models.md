---
title: Choosing models
description: Pick a model for each job the app does, from writing replies to painting and reading aloud.
---

Every AI the app uses is chosen in one place: **Settings → Models**. It has three parts: **Stories**, **Pictures** and **Tuning**. Only the first one is needed. The models that speak and listen are in **Settings → Voice**.

## Quick start

1. [Connect a service](/docs/guide/connecting-ai) in **Settings → Connections**.
2. Open **Settings → Models** and choose a **Main model**. That is enough to write stories.
3. Choose a cheap, fast **Helper model**. It does the small jobs, so your main model doesn’t have to.
4. Add **Pictures**, **Voice** or **Dictation** when you want them.

Each list shows only models that can do that job. Prices come from the service, or from the open database [models.dev](https://models.dev) when the service doesn’t give them. If another service you connected has the same model, the list says so, with its price there.

Models under **Recommended** are ones we tried in the app ourselves. They are a good place to start, and nobody pays to be there.

## Stories

**Main model** writes every reply. You can choose another for one story in its [side panel](/docs/guide/story-panel), or for one character in a group.

## Models for small jobs

You can leave all of these as they are.

- **Helper model** does small jobs, writes the [memories](/docs/guide/memory) of long stories and helps addons. Without one, the main model does them. For memories, the app asks you first.
- **Decision model** only picks between choices: who speaks next, how a new story is set up, whether a card is NSFW, and which moments get a picture. These models are very fast and cheap. OpenRouter and NanoGPT have them. Without one, the helper model decides.

- **Naming stories**, **writing and tidying** characters and presets, **describing pictures** and **writing memories** are done by the helper model unless you choose another.

## Pictures, voice and dictation

- **Pictures**: who paints, and how pictures look. See [Making pictures](/docs/guide/pictures).
- **Voice**, on its own page in Settings: who reads stories to you. See [Reading aloud](/docs/guide/reading-aloud).
- **Dictation**, on the same page: who writes down what you say. See [Dictation](/docs/guide/dictation).

## Settings for one model

Each model keeps its own creativity, reply length, thinking, memory limit and price. Add a price yourself if the service doesn’t tell the app, so [Usage](/docs/guide/usage) can count the cost.

A story’s own settings win over these.
