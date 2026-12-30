---
title: Syncing between devices
description: Keep stories, characters, and settings in step across desktop, Android, iPhone, and web using your own encrypted storage.
---

The Lazy Inn can sync your stories across devices with **no account with us**. Everything is compressed and encrypted on your device before it leaves. Add a sync password if you want to be the only one who can read the copy in your storage.

:::note[Update every device first]
Sync works differently from version 0.3. Update all your devices before you set up a new one or change your password: a device on 0.3 can't join a sync without a password.
:::

## Choosing a storage service

You pick where the encrypted files live. The app supports three built-in options, plus any storage service added by an installed addon.

| Service | Best for | Desktop & phone apps | Browser app | Request limit |
| --- | --- | --- | --- | --- |
| **Google Drive** | Most people (easiest setup) | Yes | Yes | Shared by all app users |
| **WebDAV** | Nextcloud, Synology, Koofr, InfiniCLOUD | Yes | No | Your own account |
| **S3** | Cloudflare R2, Backblaze B2, Amazon S3 | Yes | Yes (with CORS) | Your own account |

### Why WebDAV doesn't work in the browser app

WebDAV providers (including Koofr, pCloud, Yandex, and Jianguoyun) block cross-origin requests from web pages. The Lazy Inn does not proxy WebDAV requests through a server of ours because that would pass your storage password through us. If you use the browser app, choose **Google Drive** or **S3**.

## How soon changes arrive

Every change is saved to your storage a few seconds after you make it, on every service. A device that is open at the same moment gets it in about a second through the relay. Without the relay, open devices look for changes about every 45 seconds.

Google shares one request limit across everyone using the app. If it is ever reached, Settings, Backup and sync says that the storage asked for a short break. Your changes wait on your device and are saved a little later.

## Setup guides

### Google Drive

1. Open **Settings → Backup and sync** and choose **Set up sync**.
2. Choose **Google Drive** and tap **Connect Google Drive**.
3. Approve access to the app's own hidden folder (`drive.appdata`). The app cannot see or touch your other Drive files.

Google deletes the hidden app folder if you revoke the app's access from your Google account. Your devices still hold your local copies and upload them again when you reconnect.

### WebDAV (Koofr or InfiniCLOUD)

Use an **app password** whenever your provider offers one (Koofr requires one if two-factor login is on; pCloud uses your main password).

1. **Koofr (10 GB free):** open **Account → Preferences → Password → App passwords**, create a password for `lazyinn`, and use `https://app.koofr.net/dav/` as the address with your Koofr email.
2. **InfiniCLOUD (20 GB free):** turn on **Apps Connection** in your My Page settings, copy the WebDAV URL and apps password, and enter them in **Settings → Backup and sync**.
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

- **Your devices:** everything, decrypted in memory with the sync key. On desktop, encryption and storage credentials stay inside the main process.
- **Your storage service:** encrypted files, scrambled file names (keyed hashes), timestamps, and approximate sizes (padded so known pictures can't be picked out by exact byte size).
- **The relay:** only a hashed room ID (derived from both the sync key and a random file inside your storage, so someone with the key alone cannot join), connection times, IP addresses, and encrypted message sizes. It stores nothing.
- **Us:** none of your stories. For Google Drive, your sign-in passes through a small helper on our website, which doesn't keep it. We add up anonymous totals, such as how many sign-ins there were. The [privacy page](/privacy) lists them all.

One of the encrypted files holds the sync key. **With a sync password**, that file is locked and only the password opens it. **Without one**, anyone who gets into your storage, including the company that runs it, could use it to read your stories.

## Your sync password

A password is optional, on every storage service. When you set up sync you can turn on **Add a password so only you can read your copy** and type your own, at least 8 characters. You type it once on each new device. It doesn't make saving or reading slower.

**We can't recover a forgotten password**, but any device that already syncs can set a new one.

Under **Settings → Backup and sync → Sync password** you can:

- **Add one later.** Everything in your storage is saved again, locked with it, and your other devices ask for it once.
- **Change it.** You type the current one. Your other devices carry on without doing anything.
- **Turn it off.** Everything in your storage is saved again without a password, and your other devices ask you to agree once. New devices then join by signing in to your storage alone, and API keys stop syncing.

Before you add, replace or turn off a password, wait until all pictures have arrived on the device you use for it.

If you set up sync with version 0.3, your passphrase is now your sync password. It works as before, and you can keep it, change it or turn it off.

The passphrase that locks API keys on one device is separate.

## Setting up a new device

1. On the new device, open **Settings → Backup and sync** (or **Already using it on another device?** in the welcome message), choose **Set up sync**, and sign in to the **same storage account** as your other device.
2. The app finds your sync. Give the device a name, and type the sync password if you have one.
3. Stories and cards arrive first, and you can start reading straight away. Pictures follow.

Your other devices don't have to be open, as long as they finished saving. They show a short message that the new device joined. If you close the app halfway, it carries on from the same place.

If you sign in to storage that holds no sync yet, the app says so and offers to start one there. If you expected your stories, check that it is the same account: Settings, Backup and sync shows which Google account a device uses.

If the new device already has stories, the app makes an automatic safety copy first and keeps both sets.

## API keys and addon secrets

By default, API keys and addon secrets stay on the device that has them. Under **Settings → Backup and sync → API keys and addon secrets** you can turn on **Sync API keys and addon secrets**. It is the same on every device. This needs a sync password. Keys are locked on the device that holds them, and anyone who has both your password and your storage can read them. Connections to a model on this device or your own network (Ollama, LM Studio, localhost) are never synced.

When a key arrives, the app fetches that connection's model list. Turning the switch off removes the copies from your storage; keys stay on the devices that have them. Deleting a key on one device doesn't delete it on another.

## Conflicts and deleting

When two devices change the same thing while offline, **the app asks you once**, on whichever device you use first:

- **Stories:** asked when you open the story, with **Use this device's**, **Use the other's**, **Keep both** (keeps clashing edits as a swipe), or **Decide later**.
- **Characters, settings, and everything else:** shown together in **Changed on two devices**, where you pick one side for all or choose item by item.
- **Your answer applies on your other devices.** They take your choice without asking again and show a short note. If you changed something there after the question came up, that is still asked about.
- **Deleting always wins:** if one device deletes a story or card and another edits it offline, it is deleted everywhere without a question.

## Removing a device or losing your password

- **Remove a device** in **Settings → Backup and sync**, in the list of devices. Sync turns itself off there the next time the app is opened. The stories it has stay on it, and your other devices carry on. If it was still saving pictures, those stay only there. A device still on version 0.3 doesn't notice that it was removed: update it, or turn sync off on it.
- **Lost or stolen device:** remove it, then change the password of your storage account and sign that device out there. Removing it can't erase what is already saved on it.
- **Lost the password:** on a device that still syncs, open **Settings → Backup and sync → Sync password** and set a new one. Your other devices stop syncing until you type it there.
- **Lost every device and the password:** the copy in storage can't be opened. Without a password, signing in to the storage is enough to get everything back.

## The anonymous report

While sync is on, the app sends a small report once a day. It holds the kind of storage, how many devices you have, a rough range of changes, the app version and the kind of device. It has no name, account, id or text. It is on by default. To turn it off, switch off **Help improve sync** while setting up sync, or later in **Settings → Backup and sync**.

## Running your own relay

The relay is optional. It only makes changes arrive sooner on devices that are open at the same time: each change is saved to your storage first, then passed on. Without a relay, devices stay in step through storage alone.

The relay lives in the standalone `relay/` folder of the open-source [knapsync](https://github.com/thelazyinn/knapsync) repository and runs on **Cloudflare Workers with Durable Objects** (using hibernatable WebSockets so idle rooms sleep on the free plan).

1. Deploy `relay/` to your own Cloudflare account following `relay/README.md` (and point your own domain, such as `relay.example.com`, at it).
2. In The Lazy Inn, open **Settings → Backup and sync → Relay**, enter `relay.example.com`, and save.
3. The relay address is stored inside the sync key when you set up sync. Every device that joins uses the same relay.
