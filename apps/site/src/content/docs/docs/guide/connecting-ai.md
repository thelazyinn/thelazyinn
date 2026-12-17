---
title: Connecting an AI service
description: Bring your own API key from OpenRouter, OpenAI, Anthropic, Google Gemini, or any compatible service.
---

The Lazy Inn is **bring your own key (BYOK)**. You talk directly to whichever AI provider you choose—there is no middleman server, no subscription markup, and no account with us.

## Built-in cloud services

Open **Settings → Connections** and pick a service:

| Service | Protocol | Where to get an API key |
| :--- | :--- | :--- |
| **OpenRouter** | OpenAI-style | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **OpenAI** | OpenAI-style | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Anthropic** | Anthropic | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) |
| **Google Gemini** | Google Gemini | [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey) |
| **DeepSeek** | OpenAI-style | [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) |
| **Mistral** | OpenAI-style | [console.mistral.ai/api-keys](https://console.mistral.ai/api-keys) |
| **Groq** | OpenAI-style | [console.groq.com/keys](https://console.groq.com/keys) |
| **Together** | OpenAI-style | [api.together.ai/settings/api-keys](https://api.together.ai/settings/api-keys) |
| **xAI** | OpenAI-style | [console.x.ai](https://console.x.ai) |

If you are not sure where to start, **OpenRouter** gives you access to models from many labs with a single key, and **Google Gemini** offers a free tier in AI Studio.

### Custom endpoints

Choose **Custom** in **Settings → Connections** to point at any self-hosted proxy or third-party host using one of three wire protocols:

- **OpenAI-style** (`openai-completions`) — works with most services and relays
- **Anthropic** (`anthropic-messages`)
- **Google Gemini** (`google-generative-ai`)

Plain `http://` addresses are allowed only for local and home-network hosts (`localhost`, `.local`, `127.*`, `10.*`, `192.168.*`, `172.16.0.0/12`). Public endpoints require `https://`.

## Picking your default and helper models

Once a connection is saved, open **Settings → Models**:

- **Story model** — the default model used to write replies. You can override this per story or even per character in a group chat.
- **Helper model** — an optional cheaper or faster model used by addons (like Preset Smith or background helpers) when they call `inn.ai.ask({ model: "helper" })`.
- **Thinking level** — for reasoning-capable models, pick how much thinking budget to allow (and override it per story inside the story drawer).

## Models for pictures

If you want to make pictures, open **Settings → Pictures** and choose a **painter** and, if you like, a separate **scene writer**. Both use the usual model picker over the connections you already have.

- **Painters:** any OpenAI-style images service (`gpt-image`, DALL·E, or a compatible server) and Gemini image models.
- **Scene writer:** if you don’t choose one, the app uses your helper model, then your main model.

See [Making pictures](/docs/guide/pictures) for how a picture is made and what it costs.

## How your API keys are protected

- **Encrypted at rest:** API keys are stored encrypted on your device and never leave your machine except as the auth header sent straight to the provider you configured.
- **Isolated from addons:** Addons never receive your raw API keys. On desktop, the Electron main process injects keys outside the renderer; on Android and web, only the app’s own host page attaches them.
- **Excluded from backups:** Exporting a backup never copies your API keys.
- **Optional passphrase lock:** In **Settings → Connections → Lock your keys**, you can set a passphrase (at least 6 characters). When set, you enter it once per app session to unlock your keys. If you ever forget the passphrase, you can clear your saved keys and re-enter them without touching your stories.
