---
title: Syncing between devices
description: Keep stories, characters, and settings in step across desktop, Android, and web using your own encrypted storage.
---

The Lazy Inn can sync your stories across devices with **no account with us**. Everything is compressed and encrypted on your device before it leaves, using a key that only your sync passphrase can open.

:::note[New in 0.3.0]
Sync is new. If something goes wrong, your stories on each device stay as they are, and Settings, Sync says what happened.
:::

## Choosing a storage service

You pick where the encrypted files live. The app supports three built-in options, plus any storage service added by an installed addon.

| Service | Best for | Desktop & Android | Browser app | Request limit | Saves |
| --- | --- | --- | --- | --- | --- |
| **Google Drive** | Most people (easiest setup) | Yes | Yes | Shared by all app users | Every 10 minutes when safe, otherwise after every reply |
| **WebDAV** | Nextcloud, Synology, Koofr, InfiniCLOUD | Yes | No | Your own account | After every reply |
| **S3** | Cloudflare R2, Backblaze B2, Amazon S3 | Yes | Yes (with CORS) | Your own account | After every reply |
| **Addon** | Other services (via the `sync` slot) | Depends on addon | Depends on addon | Depends on service | Depends on addon |

### Why WebDAV doesn't work in the browser app

WebDAV providers (including Koofr, pCloud, Yandex, and Jianguoyun) block cross-origin requests from web pages. The Lazy Inn does not proxy WebDAV requests through a server of ours because that would pass your storage password through us. If you use the browser app, choose **Google Drive** or **S3**.

## How often each service saves

- **WebDAV and S3:** after every finished reply or edit.
- **Google Drive:** Google shares one request limit across everyone using the app, so Drive waits up to **10 minutes** when every active device already has the change (or when you only use one device). It still saves immediately when you leave the app, tap **Sync now**, add a device, or when another active device (opened within the last 3 days) is closed or offline.

## Setup guides

### Google Drive

1. Open **Settings → Sync** and choose **Set up sync**.
2. Choose **Google Drive** and tap **Connect Google Drive**.
3. Approve access to the app's own hidden folder (`drive.appdata`). The app cannot see or touch your other Drive files.

Google deletes the hidden app folder if you revoke the app's access from your Google account. Your devices still hold your local copies and upload them again when you reconnect.

### WebDAV (Koofr or InfiniCLOUD)

Use an **app password** whenever your provider offers one (Koofr requires one if two-factor login is on; pCloud uses your main password).

1. **Koofr (10 GB free):** open **Account → Preferences → Password → App passwords**, create a password for `lazyinn`, and use `https://app.koofr.net/dav/` as the address with your Koofr email.
2. **InfiniCLOUD (20 GB free):** turn on **Apps Connection** in your My Page settings, copy the WebDAV URL and apps password, and enter them in **Settings → Sync**.
3. Tap **Test and connect**. The app writes, lists, reads, and deletes a tiny test file right away.

:::caution[Double-check your password]
Services like Koofr temporarily block your account after several failed passwords. If a password is refused, the app pauses sync and will not retry automatically until you reconnect.
:::

### S3 (Cloudflare R2 or Backblaze B2)

1. Create a private bucket (for example `lazyinn-sync`).
2. Create an API key with **Object Read & Write** permission limited to that single bucket.
3. Enter the **Endpoint** (for R2: `https://<account-id>.r2.cloudflarestorage.com`), **Bucket**, **Region** (`auto` for R2, or your bucket's region such as `us-west-004` for B2), **Access key ID**, and **Secret access key**.
4. **Browser app only:** add a CORS rule on the bucket allowing your app origin, the methods `GET`, `PUT`, and `DELETE`, the `Authorization` header (and any `x-amz-*` headers, or `*` alongside `Authorization`), and exposing `ETag`:

```json
[
  {
    "AllowedOrigins": ["https://web.thelazyinn.app"],
    "AllowedMethods": ["GET", "PUT", "DELETE"],
    "AllowedHeaders": ["Authorization", "Content-Type", "x-amz-content-sha256", "x-amz-date"],
    "ExposeHeaders": ["ETag"]
  }
]
```

## What syncs and what stays on each device

| Syncs | Stays on each device |
| --- | --- |
| Stories, branches, swipes, edits, titles, participants, notes, story settings, and story-scoped addon state | Active theme, light/dark mode, app font, reading font, and chat style |
| Characters, personas, portraits, and message pictures | Text size, spacing, width, and reply-display preferences |
| Lorebooks, presets, built-in preset defaults, saved texts, folders, and custom looks | Unsent drafts, last sent prompt, and fetched model catalog |
| AI connection addresses and model choices. API keys and addon secrets too, only if you turn that on (see below). Connections to a model on this device or your home network never sync | Storage sign-ins and passwords, and API keys unless you turn that on |
| Installed third-party addons (arriving disabled until approved) | Addon window positions and local-only addon storage |
| Usage history | Vibration, notifications, update settings, tray, and mature-content switch |

## Privacy: what each party can see

- **Your devices:** everything, decrypted in memory with the key that your passphrase opens. On desktop, encryption and storage credentials stay inside the main process.
- **Your storage service:** only encrypted files (including one small file that holds your sync key, locked with your passphrase), scrambled file names (keyed hashes), timestamps, and approximate sizes (padded so known pictures can't be picked out by exact byte size).
- **The relay:** only a hashed room ID (derived from both the sync key and a random file inside your storage, so someone with the key alone cannot join), connection times, IP addresses, and encrypted message sizes. It stores nothing.
- **Us:** nothing. For Google Drive, our website runs a stateless sign-in helper that exchanges OAuth codes and refreshes tokens with no database, cookies, or logs.

## Your sync passphrase

When you set up sync, the app suggests a passphrase of six common English words, such as `oak-fern-lamp-seal-moth-gold`. It won't start until you copy it or say you wrote it down. On a new device you can type the words with spaces, capitals or without gaps. You can write your own instead (at least 10 characters), or reuse your device-lock passphrase if you have one. The app uses it to lock the sync key, then keeps that locked key in your storage. **Write the passphrase down.** Nobody, including us, can recover it, and anyone who has both your storage and your passphrase can read your stories.

Your device-lock passphrase (which protects API keys on one device) and your sync passphrase are separate. The app offers to reuse one for the other, but never does it by itself.

To change it, open **Settings → Sync → Sync passphrase**, type the current one and choose a new one. Your other devices keep working without doing anything; new devices need the new one. If you no longer have the passphrase, see “Removing a device or losing your passphrase” below.

## Setting up a new device

1. On the first device, finish **Set up sync** and keep the passphrase somewhere safe, such as a password manager.
2. On the second device, open **Settings → Sync** (or the link on the welcome screen), choose **Set up sync**, and sign in to the **same storage**. The app finds your sync and asks for the passphrase and a name for the device.
3. Approve the **"Allow this new device?"** prompt on your existing device. Keep **Settings → Sync** open there, and the prompt appears in a moment.
4. Keep The Lazy Inn open on your existing device while the new one catches up. The new device shows each step, a bar and about how long is left. If you close the app halfway, it carries on from the same place when you open it again. If your other device isn't available, tap **"My other device isn't available"** to read everything directly from storage instead.

If you sign in to storage that holds no sync yet, the app says so and offers to start one there.

If the new device already has stories, the app makes an automatic safety copy first and keeps both sets.

## API keys and addon secrets

By default, API keys and addon secrets stay on the device that has them. Under **Settings → Sync → API keys and addon secrets** you can turn on **Sync API keys and addon secrets**. It is the same on every device. Keys are locked on the device that holds them and open only with your sync key, so anyone who has both your passphrase and your storage can read them. Connections to a model on this device or your own network (Ollama, LM Studio, localhost) are never synced.

When a key arrives, the app fetches that connection's model list. Turning the switch off removes the copies from your storage; keys stay on the devices that have them. Deleting a key on one device doesn't delete it on another.

## Conflicts and deleting

When two devices change the same thing while offline, **the app asks you once**, on whichever device you use first:

- **Stories:** asked when you open the story, with **Use this device's**, **Use the other's**, **Keep both** (keeps clashing edits as a swipe), or **Decide later**.
- **Characters, settings, and everything else:** shown together in **Changed on two devices**, where you pick one side for all or choose item by item.
- **Your answer applies on your other devices.** They take your choice without asking again and show a short note. If you changed something there after the question came up, that is still asked about.
- **Deleting always wins:** if one device deletes a story or card and another edits it offline, it is deleted everywhere without a question.

## Removing a device or losing your passphrase

- **Lost a device:** remove it in **Settings → Sync → Devices** and enter your passphrase. The app wipes the old encrypted space, makes a new sync key under the same passphrase, and uploads everything under it. Your remaining devices pause and ask for the passphrase once. The removed device is told it was removed and isn't asked for the passphrase. To sync again, it has to turn sync off and join as a new device, which you must allow. It can't read what follows without the passphrase, but removing it cannot erase data already saved on it. Anyone who knows your passphrase and can sign in to your storage can read your stories, so if you don't trust the owner of a removed device, reset the passphrase too. If you close the app in the middle of a removal, it finishes the next time you open it.
- **Lost the passphrase:** under **Settings → Sync → Sync passphrase**, choose **Change passphrase**, then **I don't remember it**. Every other device stops syncing until you type the new passphrase on it, and the app warns you before you continue.
- **Lost every device and the passphrase:** the encrypted copy in storage cannot be recovered.

## Running your own relay

The relay is optional—it only speeds up delivery between open devices and fills new devices without hitting storage limits. Without a relay, devices still stay in step through storage alone.

The relay lives in the standalone `relay/` folder of the open-source [knapsync](https://github.com/thelazyinn/knapsync) repository and runs on **Cloudflare Workers with Durable Objects** (using hibernatable WebSockets so idle rooms sleep on the free plan).

1. Deploy `relay/` to your own Cloudflare account following `relay/README.md` (and point your own domain, such as `relay.example.com`, at it).
2. In The Lazy Inn, open **Settings → Sync → Relay**, enter `relay.example.com`, and save.
3. The relay address is stored inside the sync key when you set up sync. Every device that joins uses the same relay.
