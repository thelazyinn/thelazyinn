---
title: Connecting an AI service
description: Bring your own API key from OpenRouter, OpenAI, Anthropic, Google Gemini, or any compatible service.
---

The Lazy Inn is **bring your own key (BYOK)**. You talk directly to whichever AI provider you choose—there is no middleman server, no subscription markup, and no account with us.

## Quick start

1. Open **Settings → Connections** and pick a service. If you are not sure, **OpenRouter** has models from many labs with one key.
2. Press the link to get a key from the service, and paste it in.
3. Press **Connect**. The app checks the key and reads the list of models.
4. Choose a **Main model** in **Settings → Models**.

## Built-in cloud services

Open **Settings → Connections** and pick a service. **Show services for** narrows the list to stories, pictures, voices, dictation or quick choices.

| Service | Protocol | Where to get an API key |
| :--- | :--- | :--- |
| **OpenRouter** | OpenAI-style | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **NanoGPT** | OpenAI-style | [nano-gpt.com/api](https://nano-gpt.com/api) |
| **OpenAI** | OpenAI-style | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Anthropic** | Anthropic | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) |
| **Google Gemini** | Google Gemini | [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey) |
| **Google Vertex AI** | Google Vertex AI | [console.cloud.google.com](https://console.cloud.google.com/apis/credentials) |
| **DeepSeek** | OpenAI-style | [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) |
| **Mistral** | OpenAI-style | [console.mistral.ai/api-keys](https://console.mistral.ai/api-keys) |
| **Groq** | OpenAI-style | [console.groq.com/keys](https://console.groq.com/keys) |
| **Together** | OpenAI-style | [api.together.ai/settings/api-keys](https://api.together.ai/settings/api-keys) |
| **xAI** | OpenAI-style | [console.x.ai](https://console.x.ai) |
| **ElevenLabs** (voices and dictation only) | ElevenLabs | [elevenlabs.io](https://elevenlabs.io/app/settings/api-keys) |

What each one can do in the app:

| Service | Stories | Pictures | Voices | Dictation | Quick choices |
| :--- | :---: | :---: | :---: | :---: | :---: |
| OpenRouter, NanoGPT | ✓ | ✓ | ✓ | ✓ | ✓ |
| Google Gemini | ✓ | ✓ | ✓ | ✓ | |
| Google Vertex AI | ✓ | ✓ | ✓ | ✓ | |
| OpenAI, Together, xAI | ✓ | ✓ | | | |
| Anthropic, DeepSeek, Mistral, Groq | ✓ | | | | |
| ElevenLabs | | | ✓ | ✓ | |
| Ollama, LM Studio, KoboldCpp | ✓ | | | | |
| ComfyUI | | ✓ | | | |

If you are not sure where to start, **OpenRouter** gives you access to models from many labs with a single key, and **Google Gemini** offers a free tier in AI Studio.

## Google Vertex AI

Vertex AI has the Gemini models without a daily number of requests, but its key takes a few more steps. [Google Vertex AI, step by step](/docs/guide/vertex-ai) walks you through them.

### Custom endpoints

Choose **Custom address** in **Settings → Connections** to point at any self-hosted proxy or third-party host using one of three wire protocols:

- **OpenAI-style** (`openai-completions`) — works with most services and relays
- **Anthropic** (`anthropic-messages`)
- **Google Gemini** (`google-generative-ai`)

Plain `http://` addresses are allowed only for local and home-network hosts (`localhost`, `.local`, `127.*`, `10.*`, `192.168.*`, `172.16.0.0/12`). Public endpoints require `https://`.

## Next: choose your models

Open **Settings → Models** and choose a **Main model**. See [Choosing models](/docs/guide/models).

## How your API keys are protected

- **Encrypted at rest:** API keys are stored encrypted on your device and never leave your machine except as the auth header sent straight to the provider you configured.
- **Isolated from addons:** Addons never receive your raw API keys. On desktop, the Electron main process injects keys outside the renderer; on phones and the web, only the app’s own host page attaches them.
- **Excluded from backups:** Exporting a backup never copies your API keys.
- **Optional passphrase lock:** In **Settings → Connections → Lock your keys**, you can set a passphrase (at least 6 characters). When set, you enter it once per app session to unlock your keys. If you ever forget the passphrase, you can clear your saved keys and re-enter them without touching your stories.
