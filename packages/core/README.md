# `@thelazyinn/core`

Core local-first roleplay engine for **THE LAZY INN** (`AGPL-3.0-or-later`).

## Responsibilities
- Local SQLite schema, migrations and stored files.
- Multi-participant chat model (`human` | `ai`), branching chat tree (`parentMessageId` + `currentLeafId`), and branch-anchored `node_state` rollback on swipes.
- **Core Declarative Prompt Engine (`lazyinn-preset/v1`)** with KV-cache-safe ordering and named prompt injection anchors.
- **`pi-agent-core` 3-Phase Turn Runner** (`preTurn` → `mainTurn` inline tool calls → async `postTurn`) powered by `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`.
- Addon host: closed-off frames, permission checks on every call, limits, per-story state and storage.
- CCv2/CCv3 PNG/JSON character card codec, chat exporters, and full-tavern backup/restore (`.lazyinn.zip`).

## What's built so far

| Module | What it does |
| --- | --- |
| `db/store.ts` | Opens the database through the platform bridge, builds it on a work copy, runs migrations with a safety copy, startup clean-up (stopped replies, old safety copies, unused files). |
| `stories/tree.ts` | Branching story tree: add, versions (swipes), select, undo, edit, delete (erased, row kept), context start, paged branch reads, `node_state` per branch. |
| `stories/chats.ts` | Create a story with participants and greetings; delete a story. |
| `stories/export.ts` | Export the open branch as Markdown or SillyTavern JSONL. |
| `cards/*` | PNG text chunks (tEXt/zTXt/iTXt), character cards v1/v2/v3 in and out, lorebook mapping. |
| `library/characters.ts` | Import a card with its picture and lorebook (ask, keep both or replace), export as PNG or JSON. |
| `engine/engine.ts` | `createEngine`: the one door for screens. `request(name, input)` and `on(event, listener)`. Every failure is an `EngineError` with a code. |
| `engine/ai.ts` | Connections, model lists, sizes and prices, what the shared model database adds, and requests through `pi-ai` with the device layer's `streamFetch`. |
| `engine/turns.ts` | One reply at a time per story: send, reply, regenerate, continue, stop, undo, "write as me", choosing a speaker, memory limits, tools, titles, and the usage log. |
| `engine/prompt.ts` | Loads a story and builds the request: preset, every present card, notes, addon text, pictures, size estimates. |
| `engine/library.ts`, `engine/chats.ts` | Characters, personas, presets, lorebooks, themes, saved texts and sharing; the story list, folders, cast, notes and drafts. |
| `addons/host.ts`, `addons/calls.ts` | Installs, approves, starts and stops addons, and checks each thing they ask for against what the user approved. |
| `addons/frame.ts`, `addons/runtime.ts`, `addons/protocol.ts` | The closed-off frame, the `inn` object inside it, and the checked messages between the two. |
| `addons/package.ts`, `addons/manifest.ts` | Reads addon zips and manifests. |
| `services/*` | One adapter for each AI service (what it can do, its lists and how it is asked), and the shared requests for pictures, speech, dictation and quick choices. |
| `engine/decide.ts`, `engine/setup.ts`, `engine/checks.ts` | Picking between fixed options with a small model, setting up a new story from its card, noting once for each card whether it is NSFW and who may be under 18. |
| `lore/*` | Finds the lorebook entries a story mentions. Search patterns run in a worker that is stopped when one hangs. |
| `presets/*` | Converts SillyTavern presets and tidies them with AI. |
| `pictures/*`, `cards/looks.ts` | The scene sheet, the picture request for each kind of model, painting, and Looks. |
| `sounds/*` | Background sounds and effects: the tag in the text, the list of sounds, downloading them, and choosing what fits |
| `speech/*` | Reading aloud in one voice or performed from a checked script, dictation, and voice mode (`talk*.ts`), where a reply is read as lines and spoken while it is written. |
| `themes/themes.ts` | The `lazyinn-theme/v1` file format and the eight built-in palettes. |
| `sync/*` | Which tables sync and how (`kinds.ts`), where to sync to (`storage.ts`), running knapsync (`sync.ts`) and the words for a conflict (`conflicts.ts`). |
| `backup/backup.ts` | Whole-inn backup (`lazyinn-backup/1` zip with checked files) and restore onto any device. |

Tests run against the real SQLite engine through `@thelazyinn/node-host`.
