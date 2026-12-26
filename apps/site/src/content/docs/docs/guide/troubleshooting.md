---
title: Troubleshooting
description: Fixes for common macOS, Windows, Android, iPhone, browser, and local-model issues.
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

## The iPhone app doesn’t open any more

With a free Apple ID, an app installed through AltStore or SideStore runs for 7 days and then has to be renewed. Open AltStore or SideStore and refresh **The LazyInn**. Your stories are still there. Don’t delete the app, because that deletes them. See [The iPhone and iPad app](/docs/guide/iphone).

## Local model won’t connect

- **Check the server is running** and listening on the right port (`11434` for Ollama, `1234` for LM Studio, `5001` for KoboldCpp).
- **Check the `/v1` suffix:** Ollama, LM Studio, and KoboldCpp use OpenAI-compatible URLs ending in `/v1` (e.g. `http://localhost:11434/v1`).
- **On the web app (`web.thelazyinn.app`):** make sure CORS is enabled on your local server (`OLLAMA_ORIGINS="https://web.thelazyinn.app"` for Ollama, or **Enable CORS** in LM Studio). Browsers also block plain `http://192.168.x.x` LAN addresses from HTTPS pages—use the desktop or phone app for LAN servers.
- **From a phone to a desktop on the same Wi-Fi:** on iPhone, allow **Local Network** for The LazyInn in the iPhone’s Settings. Make sure your model server is bound to `0.0.0.0` (not `127.0.0.1`) and your desktop firewall allows the port.

## Web app says another tab is using the database

The browser app stores its SQLite database in Origin Private File System (OPFS) with exclusive locking so two tabs cannot corrupt your stories. Close any other tab running `web.thelazyinn.app` and reload—the app also waits briefly on startup in case an old tab is still closing.

## Forgot your API key passphrase

Your passphrase encrypts your saved API keys locally and is never stored or sent anywhere, so nobody can recover it.

In **Settings → Connections → Your keys are locked**, click **I forgot it**. This deletes only the locked API keys so you can re-enter them; your stories, characters, lorebooks, and presets are untouched.

## An addon says “Needs an update” or “Needs your approval”

- **Needs an update:** the addon was built for an older SDK version (such as SDK `0.2`). Your addon’s saved data is kept safe; install a version updated for SDK `0.3` or newer.
- **Needs your approval:** either the addon was restored from a backup or an update requested new permissions/hosts/tools. Open the **Addons** tab, review what changed, and approve it to resume.

## A picture won’t paint

- **No painter set:** open **Settings → Models → Pictures**, choose a model under **Painting**, and use **Paint a test picture** to check the connection.
- **Faces change from picture to picture:** only some models take portraits along, such as Nano Banana, GPT Image and FLUX.2. Others paint from the words alone.
- **The picture ignores the description:** for a server of your own, check **What kind of model is this?** in **Settings → Models → Pictures**.
- **ComfyUI doesn’t answer the web app:** start it with `--enable-cors-header`.
- **A link from the provider is refused:** a picture returned as a link must be on a public `https` address, and downloads are capped at 40 MB.
- **A picture you were making disappeared:** if you delete its message before it finishes, the picture is not stored.
- **Starting a character from pictures fails:** the model you use for helper tasks must be able to see pictures.

## Reading aloud or dictation doesn’t work

- **No microphone in the message box:** choose a model in **Settings → Models → Dictation** first.
- **The microphone is blocked:** allow it for The Lazy Inn in your browser’s or device’s settings, then try again.
- **Nothing was heard:** check that the right microphone is chosen in your system’s settings.
- **A performed reading fails:** press **Read it simply**, or choose a stronger model under **Writing the script** in **Settings → Models → Voice**.

## A picture in a card shows a placeholder

Pictures in card text are not loaded until you tap them, because loading one contacts the host that serves it. Tap the placeholder to load it, use **Retry** or **Open link** if it fails, or turn on **Settings → This app → Content** to load card pictures automatically. Only `https` pictures can be shown.

## Something else went wrong?

Check the [GitHub Issues](https://github.com/thelazyinn/thelazyinn/issues) page or open a new bug report with your platform, app version (shown in **Settings → About**), and the exact error message.
