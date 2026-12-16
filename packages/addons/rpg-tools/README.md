# `@thelazyinn/addon-rpg-tools`

Bundled first-party **RPG Dice & Trackers** addon for **THE LAZY INN**.

## What it does
- Tools the AI can use: `roll_dice` (such as `2d6+3`, `4d6kh3`, `d%`, advantage and disadvantage), `update_tracker` (meters such as HP, and short notes) and `modify_inventory`. A setting turns the tools off for the AI.
- `/roll 2d6+3` and `/track Mira HP -3` for the user, with no permissions.
- A glance above the message box (`inn.ui.glance`) with each character's meters, notes and items, a composer tray button opening the Trackers side window with + and - buttons, fields to edit by hand, and a reset, plus an interactive floating Roll Dice window with automatic fallback.
- Shares each character's `hp` via `inn.shared` (with `allowChanges`) and migrates v1 saved state cleanly via `stateVersion: 2`.
- A short summary of the trackers is added after the chat history, only when something is tracked.
- Trackers live in the story's saved state, so undo, swipes and branches bring older values back.

Built strictly against `@thelazyinn/sdk`. Entry: `src/index.ts`; manifest: `manifest.json`.
