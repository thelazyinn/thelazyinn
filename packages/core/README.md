# `@thelazyinn/core`

Core local-first roleplay engine for **THE LAZY INN** (`AGPL-3.0-or-later`).

## Responsibilities
- Local SQLite schema, migrations, and sync-ready repositories (UUIDv7, soft deletes, content-addressed blobs).
- Multi-participant chat model (`human` | `ai`), branching chat tree (`parentMessageId` + `currentLeafId`), and branch-anchored `node_state` rollback on swipes.
- **Core Declarative Prompt Engine (`lazyinn-preset/v1`)** with KV-cache-safe ordering and named prompt injection anchors.
- **`pi-agent-core` 3-Phase Turn Runner** (`preTurn` → `mainTurn` inline tool calls → async `postTurn`) powered by `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`.
- Extension Host lifecycle, slot registry, error isolation, and scoped addon KV storage.
- CCv2/CCv3 PNG/JSON character card codec, chat exporters, and full-tavern backup/restore (`.lazyinn.zip`).
