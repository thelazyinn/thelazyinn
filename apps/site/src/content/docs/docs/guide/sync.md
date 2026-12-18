---
title: Syncing between devices
description: Keep stories, characters, and settings in step across desktop, Android, and web using your own encrypted storage.
---

The Lazy Inn can sync your stories across devices with **no account with us**. Everything is compressed and encrypted on your device before it leaves, using a sync code only you hold.

:::note[Early preview]
Sync is currently hidden in released builds while it is tested on real devices. You can enable it in a local or custom build with `LAZYINN_SYNC=1`, or by setting `inn.sync` to `on` in `localStorage`.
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

1. Open **Settings → Sync** and choose **Set up sync** (or **Join my other device**).
2. Choose **Google Drive** and tap **Sign in with Google**.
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
| AI connection addresses and model choices (without API keys) | AI API keys and storage sign-ins/passwords |
| Installed third-party addons (arriving disabled until approved) | Addon window positions and local-only addon storage |
| Usage history | Vibration, notifications, update settings, tray, and mature-content switch |

## Privacy: what each party can see

- **Your devices:** everything, decrypted in memory with the key derived from your sync code. On desktop, encryption and storage credentials stay inside the main process.
- **Your storage service:** only encrypted files, scrambled file names (keyed hashes), timestamps, and approximate sizes (padded so known pictures can't be picked out by exact byte size).
- **The relay:** only a hashed room ID (derived from both the sync code and a random file inside your storage, so someone with the code alone cannot join), connection times, IP addresses, and encrypted message sizes. It stores nothing.
- **Us:** nothing. For Google Drive, our website runs a stateless sign-in helper that exchanges OAuth codes and refreshes tokens with no database, cookies, or logs.

## Setting up a new device

1. On the first device, finish **Set up sync** and save your **sync code** somewhere safe (such as a password manager). Nobody—including us—can recover it if you lose every device.
2. On the second device, open **Settings → Sync** (or the link on the welcome screen), choose **Join my other device**, connect the **same storage**, and enter your sync code.
3. Approve the **"Allow this new device?"** prompt on your existing device.
4. Keep The Lazy Inn open on your existing device while the new one catches up over the relay. If your other device isn't available, tap **"My other device isn't available"** to read everything directly from storage instead.

If the new device already has stories, the app makes an automatic safety copy first and keeps both sets.

## Conflicts and deleting

When two devices change the same thing while offline, **the app always asks**—nothing is silently overwritten:

- **Stories:** asked when you open the story, with **Use this device's**, **Use the other's**, **Keep both** (keeps clashing edits as a swipe), or **Decide later**.
- **Characters, settings, and everything else:** shown together in **Changed on two devices**, where you pick one side for all or choose item by item.
- **Every affected device asks** before replacing its own unsent changes.
- **Deleting always wins:** if one device deletes a story or card and another edits it offline, it is deleted everywhere without a question.

## Removing a device or losing your code

- **Lost a device:** remove it in **Settings → Sync → Devices**. The app wipes the old encrypted space, creates a brand-new sync code, and uploads everything under it. Your remaining devices pause and ask for the new code. Removing a device cannot erase data already saved on it.
- **Lost the code:** any still-connected device can display it under **Settings → Sync → Show the code**.
- **Lost every device and the code:** the encrypted copy in storage cannot be recovered.

## Running your own relay

The relay is optional—it only speeds up delivery between open devices and fills new devices without hitting storage limits. Without a relay, devices still stay in step through storage alone.

The relay lives in the standalone `relay/` folder of the open-source [knapsync](https://github.com/thelazyinn/knapsync) repository and runs on **Cloudflare Workers with Durable Objects** (using hibernatable WebSockets so idle rooms sleep on the free plan).

1. Deploy `relay/` to your own Cloudflare account following `relay/README.md` (and point your own domain, such as `relay.example.com`, at it).
2. In The Lazy Inn, open **Settings → Sync → Relay → Use a custom relay**, enter `relay.example.com`, and save.
3. The relay address is stored inside **new sync codes** when you set up sync. Every device joining with that code automatically uses the same relay.
