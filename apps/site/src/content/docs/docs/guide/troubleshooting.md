---
title: Troubleshooting
description: Fixes for common macOS, Windows, Android, browser, and local-model issues.
---

## macOS says the app is “damaged” or from an unidentified developer

The macOS desktop build is currently ad-hoc signed rather than notarized with an Apple Developer ID. Because of that, macOS Gatekeeper may block the first launch after you drag **The LazyInn** into Applications.

To open it:

1. Try opening **The LazyInn** once so macOS registers the block.
2. Open **System Settings → Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to **The LazyInn**.
3. Alternatively, clear the quarantine attribute in Terminal:

```bash
xattr -dr com.apple.quarantine "/Applications/The LazyInn.app"
```

## Windows SmartScreen warning

Windows builds are not yet Authenticode-signed, so Microsoft Defender SmartScreen may show **Windows protected your PC** on first install. Click **More info → Run anyway** (you can verify the installer’s SHA-256 against `SHA256SUMS.txt` on the [GitHub Release](https://github.com/thelazyinn/thelazyinn/releases) first).

## Android “Install unknown apps” prompt during in-app updates

When you tap **Update app** in **Settings → About** on Android for the first time, Android requires permission for The LazyInn to launch its package installer.

1. The app opens Android’s **Install unknown apps** setting for The LazyInn.
2. Turn on **Allow from this source**.
3. Return to The LazyInn and tap **Update app** again—the signed APK will download, verify its SHA-256 checksum, and open Android’s **Update app?** prompt.

## Local model won’t connect

- **Check the server is running** and listening on the right port (`11434` for Ollama, `1234` for LM Studio, `5001` for KoboldCpp).
- **Check the `/v1` suffix:** Ollama, LM Studio, and KoboldCpp use OpenAI-compatible URLs ending in `/v1` (e.g. `http://localhost:11434/v1`).
- **On the web app (`web.thelazyinn.app`):** make sure CORS is enabled on your local server (`OLLAMA_ORIGINS="https://web.thelazyinn.app"` for Ollama, or **Enable CORS** in LM Studio). Browsers also block plain `http://192.168.x.x` LAN addresses from HTTPS pages—use the desktop or Android app for LAN servers.
- **From Android to a desktop on the same Wi-Fi:** make sure your model server is bound to `0.0.0.0` (not `127.0.0.1`) and your desktop firewall allows the port.

## Web app says another tab is using the database

The browser app stores its SQLite database in Origin Private File System (OPFS) with exclusive locking so two tabs cannot corrupt your stories. Close any other tab running `web.thelazyinn.app` and reload—the app also waits briefly on startup in case an old tab is still closing.

## Forgot your API key passphrase

Your passphrase encrypts your saved API keys locally and is never stored or sent anywhere, so nobody can recover it.

In **Settings → Connections → Your keys are locked**, click **I forgot it**. This deletes only the locked API keys so you can re-enter them; your stories, characters, lorebooks, and presets are untouched.

## An addon says “Needs an update” or “Needs your approval”

- **Needs an update:** the addon was built for an older SDK version (such as SDK `0.2`). Your addon’s saved data is kept safe; install a version updated for SDK `0.3.0`.
- **Needs your approval:** either the addon was restored from a backup or an update requested new permissions/hosts/tools. Open the **Addons** tab, review what changed, and approve it to resume.

## Something else went wrong?

Check the [GitHub Issues](https://github.com/thelazyinn/thelazyinn/issues) page or open a new bug report with your platform, app version (shown in **Settings → About**), and the exact error message.
