# Architecture — THE LAZY INN

Canonical architecture reference for `thelazyinn/thelazyinn` (bundle ID `app.thelazyinn`).

---

## 1. Runtime & PlatformBridge

One React 19 + Vite + Tailwind v4 SPA (`apps/inn`) runs across all targets behind `@thelazyinn/platform`:

| Target | Shell | HTTP Streaming (`streamFetch`) | Local DB | Binary Blobs | API Key Vault |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Desktop** | Tauri v2 (macOS/Win/Linux) | Rust `reqwest` + Tauri `Channel` (zero CORS) | Native SQLite (`tauri-plugin-sql`) | Native app-data dir | AES-256-GCM encrypted file in native app-data (`connectionId`-only fetch) |
| **Mobile** | Capacitor (iOS/Android) | `capacitor-stream-http` (`URLSession`/`OkHttp`) | Native SQLite (`@capacitor-community/sqlite`) | Native app-data dir | AES-256-GCM encrypted file in native app-data (`connectionId`-only fetch) |
| **Web** | Static SPA (`thelazyinn.app`) | Browser `fetch` | SQLite WASM on OPFS | OPFS / IndexedDB | WebCrypto non-extractable key + optional passphrase in isolated IndexedDB |

**Secret Isolation Invariant:** Native bridges expose `saveSecret`, `deleteSecret`, and `streamFetch({ connectionId })` — never `getSecret()`. WebView JS and third-party addons cannot read raw API keys.

---

## 2. Core Data Model (Sync-Ready & Branch-Anchored)

All domain tables use **UUIDv7** primary keys, `updatedAt`, and `deletedAt` soft deletes. Media uses content-addressed `sha256` hashes.

- `characters` — CCv2/CCv3 character cards (`cardJson` + denormalized fields + `avatarHash`).
- `personas` — User RP identities (`name`, `nickname`, `avatarHash`, `description`, `isDefault`).
- `chats` — Sessions (`currentLeafId`, `activePresetId`, `presetValuesJson`, `modelOverrideJson`, `turnMode`).
- `chat_participants` — Unified participant roster (`kind: "human" | "ai"`, `personaId?`, `characterId?`, `role: "player" | "npc" | "gm"`, `modelOverrideJson?`, `turnOrder`, `isMuted`).
- `messages` — Acyclic branching tree (`parentMessageId`, `senderParticipantId`, `role`, `partsJson`, `createdAt`).
- `node_state` — Per-turn addon state snapshots/patches (`chatId`, `messageId`, `addonId`, `stateJson`) for automatic rollback when swiping (`< 1/3 >`) or switching branches.
- `presets` — Native `lazyinn-preset/v1` definitions.
- `lorebooks` & `lorebook_entries` — Standalone World Info books attachable globally, per-chat, or synced from `character_book`.
- `connections` — Non-secret provider configs (`protocol`, `name`, `baseUrl`, `cachedModelsJson`, `defaultRole`).
- `addon_state` — Installed addon manifests, enabled flags, active slot selections, and scoped per-addon KV storage.

---

## 3. `pi-agent-core` 3-Phase Turn Pipeline

Built on `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`:

1. **Branch Projection**: Walk `chats.currentLeafId` → root to reconstruct the active branch messages and restore each addon's latest `node_state`.
2. **`preTurn` (Deterministic Prep)**: Run sequential addon hooks (speaker turn picker, `node_state` staging) before `registerPromptInjector` emits blocks into Named Prompt Anchors.
3. **`mainTurn` (`pi-agent-core` `Agent`)**:
   - Core Declarative Prompt Engine compiles preset controls + anchors via `transformContext()`, keeping `staticPrefix` frozen at the top for provider KV Prompt Caching.
   - Active addons register typed JSON-schema tools (`tools: []` fast prose path when none are active). **No XML tag scraping.**
   - `streamFn` routes through `PlatformBridge.streamFetch({ connectionId })` using `@earendil-works/pi-ai` wire codecs.
   - Commit resulting prose, tool traces, and `node_state` patches atomically to a new child node in `messages`.
4. **`postTurn` (Async Non-Blocking)**: Fires after commit for TTS autoplay, animated companion reactions, background Memory compaction (via optional Utility Model `inn.ai.runSideAgent()`), and `SyncAdapter` queue flush.

---

## 4. Core Declarative Prompt Engine (`lazyinn-preset/v1`)

Core owns the static Zod-validated preset schema, auto-generated native UI controls, and prompt assembler (generation samplers live strictly in Model/Connection settings):
- **Controls & Co-Located Prompts**: `toggle`, `radio`, `select`, `checklist`, `slider`, `text`, `tags` grouped in `sections[]` with `showWhen` conditions, paired with `blocks[]` and an explicit `order[]` (`@history`, `@anchor:staticPrefix`, `@anchor:beforeHistory`, `@anchor:postHistory`).
- **Named Injection Anchors**: `staticPrefix`, `beforeHistory`, `inHistory@depth`, `postHistory`.
- **Card Instructions**: A card's `system_prompt` and `post_history_instructions` reach presets as `{{char.systemPrompt}}` and `{{char.postHistoryInstructions}}`. They add to the preset's own prompts, so `{{original}}` is removed.
- **Macros**: `{{char}}` (card nickname when set, otherwise the name) and `{{user}}` are expanded in card fields, control values, and addon injections. Other template variables work only in preset prompts, and validation rejects unknown ones.
- **Marker Order**: Markers present in `order[]` must follow `@anchor:staticPrefix`, `@anchor:beforeHistory`, `@history`, `@anchor:postHistory`.
- **Legacy Preset Conversion**: Handled outside Core via the `preset-smith` skill/agent addon paired with `inn.presets.validate()` (`validate_preset_schema`).

---

## 5. Extension System (`@thelazyinn/sdk`, MIT, Zero Runtime Dependencies)

External addons pair `manifest.json` with a single-file CJS entrypoint (`export default function register(inn: LazyInnAPI)` with `react` / `react/jsx-runtime` / `react-dom` / `@thelazyinn/sdk` externalized); bundled addons use `defineAddon({ manifest, register })`:

- **Swappable Slots** (1 active provider selected by user): `STTProvider`, `TTSProvider`, `ImageProvider`, `MemoryEngine`, `SyncAdapter`, `CatalogSource`.
- **Additive Hooks**: `registerTool`, `registerPreTurnHook`, `registerPostTurnHook`, `registerPromptInjector`, `registerSlashCommand`, `registerToolRenderer`, `registerSlotComponent` (`chat.overlay`, `chat.background`, `chat.composer.above`, `chat.drawer`, `chat.header.actions`, `chat.message.actions`, `chat.message.footer`, `settings.section`), `events`.
- **Host Surfaces**: `inn.ai`, `inn.state` (`kv`, `local`, branch `node`), `inn.secrets` (addon-scoped encrypted partition), `inn.net` (CORS-free fetch), `inn.presets`, `inn.lorebooks`, `inn.chats`, `inn.assets`, `inn.ui`, `inn.events`.
- **Permissions**: Declared in `manifest.capabilities.permissions`, shown at install, and enforced by the Extension Host. `chat:read` covers `inn.chats` reads, turn hooks, prompt injectors, message slot components, and turn text events. Slot providers are covered by their `capabilities.slots` declaration, so the install screen must explain that memory, sync, and TTS providers receive chat data.

---

## 6. Ecosystem Repositories (`github.com/thelazyinn`)

- `thelazyinn/thelazyinn` — Main monorepo (Core, MIT `@thelazyinn/sdk` published to npm, bundled essential addons, app).
- `thelazyinn/tavern-registry` — Zero-server PR-approved Official Addon Store & Featured Picks (deploys static JSON to `thelazyinn.app`).
- `thelazyinn/addon-template` — Starter template repo for community addon authors.
- Separate repositories later for optional, standalone, and future Pro/Craft addons.
