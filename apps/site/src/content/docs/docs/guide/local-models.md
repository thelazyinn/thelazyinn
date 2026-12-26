---
title: Using a local model
description: Run stories 100% offline with Ollama, LM Studio, or KoboldCpp on your own computer or home network.
---

You can run The Lazy Inn completely offline by connecting it to a local model server on the same machine or on another machine on your home network.

## Built-in local presets

Open **Settings → Connections**, choose one of the three built-in local services, and leave the API key blank (unless your server requires one):

| Server | Default address | Notes |
| :--- | :--- | :--- |
| **Ollama** | `http://localhost:11434/v1` | Pull any model (`ollama pull ...`) and start Ollama before testing the connection. |
| **LM Studio** | `http://localhost:1234/v1` | Enable the **Local Server** tab in LM Studio and load a model. |
| **KoboldCpp** | `http://localhost:5001/v1` | Start KoboldCpp with your GGUF model; its OpenAI-compatible endpoint listens on port `5001`. |

You can also use **Custom** with the **OpenAI-style** protocol for llama.cpp (`llama-server`), vLLM, TabbyAPI, or any other local server.

## Connecting from another device on your home network

The Lazy Inn allows plain `http://` connections to local and LAN addresses:

- `localhost` and `127.0.0.1`
- `.local` hostnames (mDNS / Bonjour)
- Private LAN ranges: `10.*`, `192.168.*`, and `172.16.*`–`172.31.*`

To connect a **phone** or another laptop to a model running on your desktop:

1. Bind your local model server to your LAN interface (`0.0.0.0`), not just `127.0.0.1`.
   - For **Ollama**, set `OLLAMA_HOST=0.0.0.0`.
   - For **LM Studio**, turn on **Serve on Local Network** in the server settings.
2. Replace `localhost` in the connection URL with your desktop’s LAN IP, such as `http://192.168.1.42:11434/v1`.
3. On a phone, make sure it is on the same Wi-Fi network and allow local network access if prompted.

## Web app (`web.thelazyinn.app`) and CORS

If you use the **desktop**, **Android** or **iPhone** app, requests go through the native bridge, so browser CORS rules do not get in the way.

If you connect to a local model from the **browser app** at `https://web.thelazyinn.app`:

- **Mixed content:** Browsers allow `http://localhost` and `http://127.0.0.1` from an `https://` page, but they block plain `http://192.168.x.x` LAN IPs. Use the desktop or phone app or put a local HTTPS proxy in front if you need LAN access from the web app.
- **CORS headers:** Your local server must allow requests from `https://web.thelazyinn.app`.
  - For **Ollama**, set `OLLAMA_ORIGINS="https://web.thelazyinn.app"`.
  - For **LM Studio**, enable **Enable CORS** in the Local Server settings.
