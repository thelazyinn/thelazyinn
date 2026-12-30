---
title: Backups and moving devices
description: Export everything as a single zip file, move to another phone or computer, and restore safely.
---

Because The Lazy Inn has no cloud account, **backups are plain `.zip` files** (`lazyinn-backup/1`) that you control. You can keep them in your own folder, a USB drive, or any cloud drive you already trust.

## Creating a backup

1. Open **Settings → Backup and sync**.
2. Click **Save backup**.
3. Save the `.zip` file wherever you like. On Android, files save directly into `Documents/The Lazy Inn/`. On iPhone and iPad, look in the **Files** app under **On My iPhone → The Lazy Inn**.

### What is included in a backup

- All stories, branching message trees, swipes, story notes, and story-scoped addon state
- All characters, personas, portraits, and pictures attached to messages, including pictures you made in stories
- All lorebooks, presets, and custom looks
- Installed third-party addons and your connection settings (provider name, model choices, and endpoints)

### What is intentionally left out

- **API keys and secrets** — never written to backup files. After restoring on a new device, re-enter your API keys in **Settings → Connections**.
- **Device-only state** — appearance/device preferences, cached model catalogs, unsent drafts, sent-prompt debug history, and floating addon window positions stay local to each device.

## Restoring a backup (or moving to another device)

1. Open **Settings → Backup and sync** on the target device.
2. Click **Restore from backup** and pick your `.zip` file.
3. The app checks the archive and shows what it contains (counts of stories, characters, personas, lorebooks, presets, and connections) before replacing anything.
4. Confirm to finish the restore.

### Safety copies and atomic swap

Restoring is built so a damaged file or an interrupted restore cannot wipe out your existing stories:

- **Built into a separate database first:** the backup is unpacked, schema-migrated if it came from an older app version, and verified in a temporary working database before touching your active database.
- **Automatic safety copy:** before swapping the restored database in, the app saves a safety copy of your previous database. You can inspect, restore, or delete safety copies in **Settings → Backup and sync**.

:::caution[Restored addons require re-approval]
Third-party addons imported from a backup start disabled with status **Needs your approval**, because the new device does not know where they came from. Review their permissions in the **Addons** tab before turning them back on.
:::
