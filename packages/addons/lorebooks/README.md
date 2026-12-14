# `@thelazyinn/addon-lorebooks`

Bundled first-party **Lorebooks (World Info)** addon for **THE LAZY INN**.

## What it does
- Looks through the latest messages (and what the user just wrote) for the keys of each entry in the lorebooks that count in the story, and adds the matching entries to the AI's prompt.
- Understands constant entries, secondary keys, case, whole-word matching (languages written without spaces still match), patterns, recursive scanning, priority, a token budget per book, and position or depth.
- A "Lore in this story" side window (opened from the composer tray) shows which entries are in use and why, with settings for the default scan depth and whole-word matching.
- Books are loaded once per story and reloaded when lorebooks change.

Built strictly against `@thelazyinn/sdk`. Entry: `src/index.ts`; matching: `src/scan.ts`.
