# Architecture — THE LAZY INN

Canonical architecture reference for `thelazyinn/thelazyinn` (bundle ID `app.thelazyinn`).

**Status:** version one core, preset system, and add-on SDK (`0.3.0`) are implemented. Built: `lazyinn-preset/v1`, prompt assembly and preset layering, sandboxed add-ons with tools/draw/change/pages/takeovers, and local SQLite persistence.

---

## 1. One App, Engine Inside

THE LAZY INN is one complete app. The engine ships inside it, with no server to run, no login, and no network port open.

```text
┌──────────────────────────────┐
│ Screens (apps/inn)           │  React 19, Vite, Tailwind v4
└──────────────┬───────────────┘
               │  internal contract: requests and live events
┌──────────────┴───────────────┐      ┌─────────────────────────┐
│ Engine (@thelazyinn/core)    │◄────►│ Addons                  │
│ pi-agent-core + pi-ai inside │      │ one sandbox per addon   │
└──────────────┬───────────────┘      └─────────────────────────┘
               │  PlatformBridge
┌──────────────┴───────────────┐
│ Device layer                 │  database, files, keys, network
└──────────────────────────────┘
```

- **Screens** show state and send requests. They never touch the database, build prompts, or call AI providers.
- **Engine** owns all story logic. It is browser-safe TypeScript with no Node-only imports, so the same code runs on every target.
- **Internal contract** is private to this repository. It is not a public client SDK. Its messages are plain serializable data, so the engine can move to another process or thread without changing the screens.
- **The engine runs in the app's page on every target**, because addon sandboxes need a page. If the page goes away, the device layer cancels its requests.
- **Device layer** is the only part that differs between targets.

`pi-agent-core` runs one AI turn: streaming, tool calls, and abort. `pi-ai` talks to providers. Neither stores chats, shortens long ones, undoes, searches, recovers from a crash, or hosts addons. The engine provides all of that. Pin exact `pi` versions and test each update before taking it.

---

## 2. Targets & PlatformBridge

| Target | Version one | Shell | Streaming HTTP | Database | API key vault |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Desktop** | macOS, Windows | Electron | Electron main process | Electron's built-in `node:sqlite`, in a helper process | AES-256-GCM encrypted file, opened only in the main process |
| **Android** | Yes | Capacitor | `capacitor-stream-http` plugin | `@capacitor-community/sqlite` plugin | AES-256-GCM encrypted file in the app's private folder |
| **Web** | Yes, as an installable PWA | Browser | Browser `fetch` | SQLite WASM on OPFS (`@sqlite.org/sqlite-wasm`, `opfs-sahpool`) | WebCrypto, with an optional passphrase |
| **iPhone, iPad** | Yes, iOS 16 and newer | Capacitor | As Android | As Android | As Android, outside iCloud's reach |
| **Linux** | Later | Electron | As Desktop | As Desktop | As Desktop |

Binary files are stored by `sha256` hash in the app-data folder, or in OPFS on the web.

**Bridge rules**

- `db` offers `query` for reads and `batch` for writes. Every statement in a batch commits, or none does. There are no open-ended transactions. SQL is sent exactly as written, with values bound.
- Migrations, backups, and restores work on a second database. It replaces the current one in a single step, only after its links and file have been checked.
- The vault offers `saveSecret`, `deleteSecret`, and `hasSecret`, never `getSecret()`. Requests name a `connectionId`, and the device layer attaches the key.
- Each key is bound to the server origin it was saved for and is never sent to another origin. Requests with a key never follow redirects.
- Plain `http` works only for this device and the home network.
- A passphrase for the vault is optional on every target and off by default.
- Android's own cloud backup is turned off, so stories and keys don't leave the device that way. On an iPhone they are in `Library`, in folders marked to stay out of iCloud and computer backups. Only files the user saves are in `Documents`, which the Files app shows and iCloud backs up. The shared network cache is off, because iOS would write requests to disk with the keys in them.
- On Desktop, code in the app's page cannot read a stored model key. On phones and the web the page must handle the key to send it, and addons can't reach it because they run in sandboxes.
- Phones use ready-made plugins for the database, files, streaming, notifications and the service that keeps a reply running. The database rules live once, in `packages/platform/src/db-host.ts`. Its SQL must not use `RETURNING`, or columns named `last_modified` or `sql_deleted`, because the SQLite plugin rewrites such statements. On an iPhone our own Swift does what no plugin does: `InnRequestPlugin` (sync's storage requests, the sign-in window, whether there is internet) and `InnReplyPlugin` (time to finish a reply).

**Desktop rules:** the page runs with context isolation and sandboxing on and Node integration off. It reaches the main process only through the typed bridge, and every browser permission request is refused unless the app itself needs it. Closing the window hides it to the tray. `electron-builder` makes the installers.

**Web limits**

- The app asks the browser for persistent storage. It warns people early that clearing site data deletes their stories, and reminds them to back up.
- Some providers refuse requests from a browser. Testing a connection reports that plainly on the connection page.
- Only one window can hold the database. An installed app and a browser tab share the same storage, so a second window offers "Use here instead".

---

## 3. Data Model (Sync-Ready & Branch-Anchored)

One SQLite database on the device, used only by the engine. User data has **UUIDv7** ids and an `updatedAt` time, so sync can tell what changed.

**Stories**
- `chats` — Title, folder, pin, archive, current position (`currentLeafId`), preset and its control values, model, generation settings, and memory limit.
- `folders` — Groups of stories. They don't nest.
- `chat_participants` — One roster for people and characters, with a saved name and picture, turn order, mute, and an optional model. Switching persona adds a participant, so old messages keep their speaker.
- `messages` — The branching tree (`parentMessageId`). Swipes and edited resends are siblings. `status` is `streaming`, `complete`, `stopped`, or `failed`. `partsJson` holds text, pictures, thinking, and tool calls. Each message remembers the child last open under it (`lastChildId`) and where the AI starts reading (`contextStartId`).
- `story_chapters`, `story_facts` — What is remembered of a long story (schema version 10, section 5). They are backed up with their story, and sync apart from it.
- `message_files`, `message_search` — Pictures used by messages, and the full-text search index.
- `pictures` — Pictures made in stories or for portraits (schema version 4). `chats.aiPictures` is the per-story switch that lets the story AI make them, and it is off by default.
- `node_state` — Addon state per message, so undo, swipes, and branches roll it back.
- `chat_notes`, `drafts`, `sent_prompts` — Pinned notes, unsent text, and the exact prompt of each story's latest reply.

**Library**
- `characters` — CCv2/CCv3 cards. A card's built-in lorebook becomes a linked lorebook on import and returns to the card on export.
- `card_checks` — What a small model said about each character and persona: NSFW or not, and whether anyone is under 18 (schema version 8). It holds for one exact text, goes into backups but never into sync, and is never taken from an imported card.
- `personas`, `presets`, `themes`, `saved_texts`. Personas have a `looks` field.
- `lorebooks`, `lorebook_entries`, `lorebook_links` — Global, or linked to stories and characters.
- `files` — Pictures and addon packages, stored outside the database by `sha256` hash.

**App**
- `connections`, `model_catalog`, `model_settings` — Providers without secrets, their models, and the user's corrections and limits.
- `voices` — Who speaks with which voice, for a story, character or persona and one set of voices (schema version 7).
- `settings`, `device_settings`, `prompt_overrides` — Choices that can sync, choices that stay on the device, and edited built-in prompts.
- `addons`, `addon_requires`, `addon_storage`, `chat_addons`, `preset_addons` — Installed add-ons, dependencies, approved permissions, global/story/preset toggles, and storage.
- `usage_log` — One row per AI request with its cost. It survives deleting a story.

**Rules**
- **Deleting is permanent.** The app asks first. Stories can be archived instead. Deleting a folder asks whether to delete its stories or keep them. A deleted message is emptied, but its row stays so later messages remain linked.
- Stories stay readable after a character, persona, preset, or connection they use is deleted.
- Links are enforced by the database and never cascade.
- The app saves a safety copy before each migration and restore, and goes back to it if the step fails. Safety copies are removed after 7 days.
- **A full backup** is one `.lazyinn.zip` file, which also moves stories between devices. It never contains API keys. Restoring replaces everything on the device, and addons that don't come with the app stay off until the user approves them again.

---

## 4. The Turn

1. **Load the branch.** Walk from `chats.currentLeafId` to the root, and restore each addon's latest `node_state` (`stateVersion` migrations run via `inn.state.onUpgrade`).
2. **`change.*` hooks.** Run change hooks (`change.message`, `change.speaker`, `change.liveText`, `change.reply`, `change.afterReply`): choose speaker, stage state, or cancel cleanly.
3. **Build the prompt.** Layer enabled add-on `preset.extend` rules (`PresetAddition`) onto the active preset without altering saved presets, combine the cards of everyone present in a fixed order, lorebooks, pinned notes, addon injections (`prompt.inject`), and story messages (sections 5 and 6).
4. **`mainTurn`.** Run the `pi-agent-core` `Agent`. Addon tools are typed with JSON schema; with none active, the turn is plain prose. **Nothing is ever scraped from tags in the prose.**
5. **Commit.** Save the finished reply, tool results, and `node_state` changes together.
6. **`postTurn`.** Run follow-up work on the saved reply. The next message waits for it, and the user can skip it.

**Interrupted replies.** The reply row is created when streaming starts and updated at short intervals. On the next start, any row still marked `streaming` becomes `stopped` and is shown with **Continue** and **Try again**. `node_state` staged by an unfinished turn is discarded. The engine never restarts a reply by itself, because that would spend the user's credit.

| Event | Desktop | Android | iPhone, iPad | Web |
| :--- | :--- | :--- | :--- | :--- |
| App in the background | Continues | Continues under a foreground service with a notification, where the system allows it | About half a minute; longer from iOS 26, where the system allows it | May be paused by the browser |
| Window closed or app swiped away | Continues in the tray | Request cancelled, saved part kept | Request cancelled, saved part kept | Stopped, saved part kept |
| Quit, crash, or power loss | Saved part restored | Saved part restored | Saved part restored | Saved part restored |

Background replies on phones are a bonus. Nothing may depend on them.

**Undo** moves the chat back to before the user's last message and returns that text to the message box. Addon state rolls back with it.

---

## 5. Long Stories

A story is sent word for word while it fits. When it outgrows the limit, its oldest part is remembered: the engine writes chapters and facts from the original messages and sends those instead. The engine does this, not an addon (`packages/core/src/memory`). Original messages are never changed or deleted.

1. **The memory limit** can be set per model, up to the model's full context window, and per story. It starts at 100,000 tokens, or the model's full size if that is smaller.
2. **Before each turn, the engine estimates the size of every prompt part** and keeps room for the reply. It corrects its estimates with the token counts providers report. The memory gauge shows the same numbers and what a reply could cost.
3. **Chapters are written in the background after a reply**, when the messages fill 90% of their room, and make room down to about half. That happens rarely, so providers can keep reusing their cached copy. If a story is too large before a reply, such as an imported one, the reply waits for its chapters, and Stop works meanwhile.
4. **A chapter covers a run of messages** (`story_chapters`): one line, a recap, its scenes, and facts (`story_facts`), each with the passage it came from. A later fact can mark an earlier one as no longer true.
5. **Memory follows branches.** A chapter counts only when its messages are on the open branch, one after the other from the first message. It keeps a hash of its text. After an edit it is hidden at once, along with facts whose passage is gone, and the next reply waits until it is written again. What the person edits, pins or deletes goes into a row of its own (`story_facts` without a `chapterId`), which takes the place of the chapter's fact when memory is read, also when a new chapter says it in other words. Background writing never touches those rows, so neither a rewrite nor another device undoes them. Deleting a message also deletes its facts and empties the chapters that cover it.
6. **Two parts reach the prompt.** What always holds stands before the messages, at `beforeHistory`. What fits the latest message stands right before that message. It is found by a word search on the device, and when there is more than fits, the helper model may say where to look. A reply waits at most three seconds for that and never fails with it.
7. **The helper model writes, or a model chosen for it.** Without either, the app shows the cost and asks before it uses the story's own model. It also asks before writing that costs a dollar or more at once.
8. **A start the person set by hand holds.** Nothing before it is read or remembered. While memory is on, setting one turns off `autoMoveStart`, because the app couldn't tell the two apart. When memory is on but can't be written, a story that may leave out its oldest messages does so for that reply. With memory turned off, the story stops at the limit, or leaves out its oldest messages if the person allows it.
9. **Pinned notes are always sent.** If the parts that must always be sent are too big by themselves, the app lists the largest and the turn does not start.

---

## 6. Prompt Engine (`lazyinn-preset/v1`)

Core owns the Zod-validated preset schema, the controls generated from it, and the prompt assembler. Samplers live in model, connection, and chat settings, never in presets.

- **Controls:** `toggle`, `radio`, `select`, `checklist`, `slider`, `text`, and `tags`, grouped in `sections[]` with `showWhen` conditions. They pair with `blocks[]` and an explicit `order[]` (`@history`, `@anchor:staticPrefix`, `@anchor:beforeHistory`, `@anchor:postHistory`).
- **Injection anchors:** `staticPrefix`, `beforeHistory`, `inHistory@depth`, `postHistory`. The static prefix stays first and unchanged so providers can cache it.
- **Card instructions:** a card's `system_prompt` and `post_history_instructions` reach presets as `{{char.systemPrompt}}` and `{{char.postHistoryInstructions}}`. They add to the preset's own prompts, so `{{original}}` is removed.
- **Macros:** `{{char}}` (the card's nickname when set, otherwise its name) and `{{user}}` expand in card fields, control values, and addon injections. Other variables work only in preset prompts, and validation rejects unknown ones.
- **Marker order:** markers in `order[]` must follow `@anchor:staticPrefix`, `@anchor:beforeHistory`, `@history`, `@anchor:postHistory`.
- **Prompt Inspector:** shows exactly what was sent, by source.
- **Other preset formats:** SillyTavern and NemoEngine presets are converted once, on import (`presets/convert.ts`), and can then be tidied by AI into a copy that must pass the same checks.
- **Lorebooks** are part of the engine (`lore/`). Entries match on words or patterns in the latest messages, and up to 6,000 tokens go into the prompt.
- **Story setup:** when a story starts, a small model reads the card once and picks some of the preset's controls. It never runs again during the story, so a scene can't push its own mood further. The user sees what was picked and can undo it. What they set themselves is never changed.
- **Card check:** a card or persona is read once when it is added or edited, in the background, by the decision model, else the helper model, else the main model (`engine/checks.ts`). The library, story setup and the rule that keeps sexual scenes off all use that one answer. Cards from before the check and cards from sync are read only by a decision model, because a bigger one could cost real money.
- **Sexual scenes** are a section of the default preset. It is off, shown only while mature content is on, and left out whenever a card, its Looks, its own lorebook or a persona speaks of someone under 18, or hasn't been checked. Story setup may switch it on for a card that clearly asks for it.

---

## 7. Addons (`@thelazyinn/sdk`, MIT, Zero Runtime Dependencies)

Addons are the only public way to extend the app. Each one runs in its own sandbox, and bundled addons follow the same rules as everyone else's.

**The sandbox**

- An addon's logic runs in a Web Worker inside a hidden `<iframe sandbox="allow-scripts">`, one per addon, with a policy that blocks network access. It cannot reach the app's page, the database, model keys, or other addons.
- It talks to the engine only through one private message port. The engine checks every request against the approved permissions.
- Network requests go through the device layer, limited to hosts the addon declares. Addon secrets are tied to one host and can't be read back.
- The app never loads an internet address supplied by an addon, a card, or the AI, because an address can carry story text out.
- A crashed or stuck addon is stopped and reported. It never takes the chat down.
- No addon can start programs or background services on the user's computer.
- Safari's engine lets a worker open `caches`, which every addon would share. `WORKER_LOCK` in `packages/core/src/addons/frame.ts` removes it in each worker before any addon code runs, also in workers an addon starts itself.
- Addons are turned on for a browser engine only after the sandbox attack tests pass on it.

**Permissions**

- Users approve one plain-language list at install: permissions, hosts, tools the AI can call, slots, and whether the addon draws its own panel. An update that asks for more stays off until they approve it.
- `story.read` covers reading the open story. `story.write` covers changing messages or cast. `chat.control` lets add-ons drive replies (`chat.send`, `chat.reply`) under spending limits. `chat.look` covers marks and chat styling. `prompt` covers shaping what the AI is told (`prompt.inject`, `preset.extend`, `change.*`). `library.read` and `library.write` cover library items, while `inn.library.presets.save` without `library.write` saves one new user-approved preset. Tools can receive parts of the story from the AI, so they are listed too.
- An addon that can read the story or library and can also reach the internet gets a clear extra warning.
- A package with the same id from a different source is a new addon and gets none of the old one's data or approval.
- AI calls by addons, pictures and reading aloud included, are limited and logged. Addons can't start replies by themselves.
- Files from the official registry are verified by SHA-256. Anything else shows a clear warning.

**What addons can add**

- **Hooks & Presets:** tools, `change.*` hooks, `prompt.inject`, `preset.extend`, slash commands, `shared` values (`allowChanges`/`offer`), and typed events. Each has a time limit; failed hooks don't stop the reply, and mistakes are surfaced cleanly.
- **Interface & Drawing:** composer tray buttons (`place: "tray"`), story drawing parts (`draw.part`, `draw.look`, `draw.marks` + `chatCss` within scoped shadows), app-drawn windows (`ui.panel` + `ui.open`), and top-level add-on pages (`pages.add`) are described as data (`View`) and drawn by the app so they match light/dark themes across phone, tablet, and desktop. Each shows the add-on's name.
- **Self-drawn frames & takeovers (`draw.takeover`, `frames`):** run in visible sandboxed frames with theme & spot support (including crash recovery back to standard chat). Because browsers can't block DNS lookups inside an HTML frame, the install screen warns when an add-on both reads story/library data and declares frames or network access.
- **AI calls:** `ai.ask` for text, `ai.decide` to pick between fixed options, and `ai.picture` and `ai.readAloud`, which ask the app to do it with the models the user chose.
- **One slot:** `catalog` adds a source to Discover. Pictures, voices, sync storage and lorebooks belong to the app; see "AI services" below.

**Status:** runs on the web, desktop, Android, and iPhone and iPad, with attack tests in `apps/inn/e2e`.

---

## 8. Themes & Sharing

- A theme is one file of data: colors, fonts, corners, and an optional background picture. It contains no CSS or code, so an app update is less likely to break it.
- Presets, characters, and lorebooks are also shared as single files. Imports are validated before anything is saved.
- The Discover page (Tavern Hub) lists approved addons and hand-picked characters from a static JSON registry. Users can install anything else from a file or link.

---

## 9. Safety Rules

- No port is open by default, on any target.
- AI replies, cards, presets, themes, and addon text are untrusted. They are sanitized before display, and the app's content security policy blocks injected scripts.
- Failures are shown, never hidden. A failed load must not look like an empty list.
- Importing or opening a file never runs code from it. Addons run only after the user approves them.

---

## 10. After Version One

- **Sync** is the `packages/knapsync` engine, run by `packages/core/src/sync`. It keeps an encrypted copy in the user's own storage: Google Drive, WebDAV, or S3. `apps/counter` adds up anonymous totals about it.
- Devices share data through sync. There is no device pairing or remote control.
- Long-term character memory and multiplayer rooms build on the participant model above.

---

## 11. AI services, pictures and voice

**Adapters.** Each AI service is one adapter in `packages/core/src/services`. It says where the service's lists are, what each model can do (`text`, `pictures`, `speech`, `dictation`, `decisions`), and how a job is asked for. The screens and the engine only ask what a model can do, so Settings → Models offers each job only the models that fit. `CONTRIBUTING.md` explains how to add one.

**Pictures.** A helper model keeps a scene sheet: who is there, what they wear now, where they are. It is carried from one picture to the next. The request is then written for the kind of model: a short instruction with reference portraits for models that edit pictures, plain sentences for others, and tags for tag-trained ones. ComfyUI runs a workflow, the app's or the user's own.

**Reading aloud.** *Simple* reading takes out marks and reads in stretches, also while the reply is still being written. *Performed* reading has a helper model write a script with a narrator, characters and feelings. The script is checked line by line against the message: a character only says what stands in quotation marks, narration may be reworded a little, and anything made up makes the app refuse the script. Sound is asked for a little ahead of the voice, so stopping early doesn't pay for the rest. Voices, backgrounds, effects and the microphone all open their output with `openSpeaker`, which handles what an iPhone needs.

**Dictation.** The page records, cuts the sound at pauses and sends each piece on its own. Words appear in the message box as they come. It never sends a message by itself, and recordings are never saved. Services that take a word list get the names from the story.

---

## 12. Repositories (`github.com/thelazyinn`)

- `thelazyinn/thelazyinn` — Main monorepo: Core, the app, bundled addons, and `@thelazyinn/sdk` (published to npm).
- `thelazyinn/tavern-registry` — Approved addons and featured characters, published as static JSON to `thelazyinn.app`.
- `thelazyinn/addon-template` — Starter template for addon authors.
