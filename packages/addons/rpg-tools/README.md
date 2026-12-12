# `@thelazyinn/addon-rpg-tools`

Bundled first-party **RPG Dice & Simple Tracker** addon for **THE LAZY INN**.

## Capabilities
- Registers inline `pi-agent-core` tools (`roll_dice`, `update_tracker`, `modify_inventory`) with strict Zod/JSON schemas.
- Persists tracker & inventory snapshots via Core's **Branch-Anchored `node_state`** so swiping (`< 1/3 >`) or branching cleanly rewinds world state.
- Renders a compact tracker HUD in `chat.drawer` and optional draggable widget in `chat.overlay`, plus clean collapsed tool pills in the message stream.

Built strictly against `@thelazyinn/sdk`.
