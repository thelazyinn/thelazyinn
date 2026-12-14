# `@thelazyinn/addon-rpg-tools`

Bundled first-party **RPG Dice & Trackers** addon for **THE LAZY INN**.

## What it does
- Tools the AI can use: `roll_dice` (such as `2d6+3`, `4d6kh3`, `d%`, advantage and disadvantage), `update_tracker` (meters such as HP, and short notes) and `modify_inventory`. A setting turns the tools off for the AI.
- `/roll 2d6+3` and `/track Mira HP -3` for the user, with no permissions.
- A card above the message box with each character's meters, and a Trackers panel with + and - buttons, fields to edit by hand, and a reset.
- A short summary of the trackers is added after the chat history, only when something is tracked.
- Trackers live in the story's saved state, so undo, swipes and branches bring older values back.

Built strictly against `@thelazyinn/sdk`. Entry: `src/index.ts`; manifest: `manifest.json`.
