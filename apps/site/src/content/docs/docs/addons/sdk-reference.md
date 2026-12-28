---
title: SDK API reference
description: Concise reference for every export in @thelazyinn/sdk.
---

> **Applies to:** `@thelazyinn/sdk` · [npm](https://www.npmjs.com/package/@thelazyinn/sdk) · [TypeScript source on GitHub](https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk/src)

`@thelazyinn/sdk` is a small, zero-dependency, MIT-licensed package. Your editor gets full autocomplete directly from its bundled `.d.ts` files; this page is a quick map of the entire surface.

## Entry points & constants

| Export | Kind | Purpose |
| :--- | :--- | :--- |
| `defineAddon(addon)` | Function | Default export of `main.js`. Receives `{ register(inn: Inn): Maybe<void> }`. |
| `defineFrame(run)` | Function | Default export of any frame file declared in `manifest.frames`. Receives `(frame: FrameApi) => Maybe<void>`. |
| `SDK_API_VERSION` | string | Current SDK version constant. |
| `PERMISSIONS` | Tuple | All 9 permission strings (`story.read`, `story.write`, `chat.control`, `chat.look`, `prompt`, `ai`, `library.read`, `library.write`, `network`). |
| `SLOTS` | Tuple | `["catalog"]`. |
| `WORKS_IN` | Tuple | `["story", "page"]`. |
| `PRESET_SCHEMA_VERSION` | `"lazyinn-preset/v1"` | Preset schema identifier. |
| `InnSdkError` | Class | Error shape thrown by host calls. Always inspect `error.code` (`InnSdkErrorCode`), not `instanceof`. |

## `Manifest` (`manifest.json`)

| Field | Required | Notes |
| :--- | :--- | :--- |
| `id`, `name`, `version`, `sdkVersion` | Yes | Reverse-domain id (not `thelazyinn.*`), semver `version`, semver range `sdkVersion`. |
| `worksIn` | Yes | Non-empty subset of `["story", "page"]`. |
| `stateVersion` | No | Integer `1`–`10000` (default `1`). Pair with `inn.state.onUpgrade`. |
| `description`, `author`, `homepage`, `license`, `icon` | No | `homepage` must be `https://`; `icon` is `lucide:*`, `emoji:*`, or `asset:assets/*`. |
| `permissions` | No | Subset of `PERMISSIONS`. |
| `hosts` | No | Up to 30 hostnames (requires `network`; no shared-host wildcards). |
| `tools` | No | Up to 40 `{ name, label, description }` declarations (`name`: `/^[a-z][a-z0-9_]{0,47}$/`). |
| `chatCss` | No | Path to `.css` file in the package (requires `chat.look`). |
| `fonts` | No | Up to 20 `{ name, file }` entries (`.woff2`, `.woff`, `.ttf`, `.otf`). |
| `frames` | No | Up to 20 `{ id, file, css?, wasm? }` custom iframe modules. |
| `slots` | No | `["catalog"]`, to add a source to Discover. |
| `requires` | No | Up to 20 `{ id, version, optional? }` addon dependencies. |

## `Inn` (passed to `register`)

| Namespace | Key methods |
| :--- | :--- |
| **Metadata** | `addonId`, `sdkVersion` |
| **Events** | `on(name, handler)` — 20 typed events (all include `by: By`: `user`, `ai`, `app`, or `{ kind: "addon", addonId }`) |
| **`story`** | `story.run(work)` — mutate `story.state` outside a turn (`BUSY` while streaming) |
| **`chat`** | `current`, `send`, `reply`, `regenerate`, `continue`, `stop`, `undo`, `writeAsMe`, `skipAddons`, `page`, `message`, `versions`, `add`, `edit`, `delete`, `chooseVersion`, `restore`, `composer.{get,set,insert,focus}`, `cast.{add,remove,replace,reorder,update,setPersona}`, `options.{get,set,models}`, `notes.{list,save,delete}`, `memory.{measure,setStart}`, `lastPrompt`, `scrollTo`, `openDrawer` |
| **`change`** | `message`, `speaker`, `liveText`, `reply`, `afterReply` |
| **`draw`** | `part(part, rule)`, `look(rules)`, `marks({ when?, find, onAction? })`, `takeover({ frame, title, keepBox? })`, `refresh(part?)` |
| **`ui`** | `panel`, `glance` (a quick look: one shared button above the message box, or the strip there on a phone), `open(id, data?, options?)`, `close(id, answer?)`, `button`, `onMessageAction`, `toast`, `saveFile` |
| **`frames`** | `post(frame, data, copy?)`, `onMessage(frame, handler)` |
| **`tools`** | `add({ name, parameters, isEnabled?, display?, execute })` |
| **`commands`** | `add({ name, description, usage?, execute })` |
| **`prompt`** | `inject(handler)` — anchors: `staticPrefix`, `beforeHistory`, `inHistory` (`depth`), `postHistory` |
| **`preset`** | `current()`, `extend(addition)` (`sections`, `controls`, `blocks`, `places`, `lines`, `fill`) |
| **`pages`** | `add({ id, title, icon?, frame?, render?, onAction? })` |
| **`settings`** | `define(fields)`, `get(chatId?)` — kinds: `text`, `longText`, `number`, `toggle`, `choice`, `secret`, `server` (`perStory` on non-secret/server) |
| **`shared`** | `set`, `get`, `allowChanges`, `change`, `offer`, `call` |
| **`pictures`** | `add(bytes, mimeType, alt?)`, `bytes(picture)` |
| **`slots`** | `catalog({ name, list, download })` |
| **`state`** | `kv` (synced in backups), `local` (device-only), `onUpgrade((value, oldVersion) => ...)` |
| **`ai`** | `ask({ model?: "helper" \| "main", system?, prompt, maxTokens? })`, `decide(request)`, `picture(request?)`, `readAloud(messageId?)`, `countTokens(text)` |
| **`secrets`** | `set(name, value, host)`, `has(name)`, `delete(name)`, `listKeys()` |
| **`net`** | `fetch(url, { method?, headers?, secretHeaders?, body? })` |
| **`assets`** | `text(path)` |
| **`library`** | `character(id)`, `characters()`, `personas()`, `presets.{validate,list,get,save,delete}`, `lorebooks.{list,forStory,save,delete}` |

## `inn.ai` requests

| Type | Shape |
| :--- | :--- |
| `DecideRequest` | `{ state, questions: { [name]: { question, options: { [option]: meaning } } } }`. `state` has up to 400,000 characters. Up to 20 questions with 2 to 26 options each. A name has up to 64 letters, digits, `_`, `.` or `-`; a question up to 2,000 characters, an option 100 and its meaning 1,000. Answers in up to 30 seconds with one option, or `null`, for each name. |
| `PictureRequest` | `{ messageId?, what? }`. The newest message when `messageId` is left out. `what` has up to 2,000 characters. |

`decide` uses the user's decision model, or else the helper or main model. `picture` and `readAloud` work only on the open story and fail with `NOT_FOUND` elsewhere. All of them fail with `AI_UNAVAILABLE` when no suitable model is chosen, and `picture` with `BUSY` while another picture is being made in the story.

## `FrameApi` (passed to `defineFrame`)

| Member | Purpose |
| :--- | :--- |
| `data` | Initial `JsonValue` passed when mounting or opening the frame. |
| `theme` | Active colour map + `mode` (`"dark"` \| `"light"`). |
| `screen` | `{ size: "phone" \| "tablet" \| "desktop", width, height, touch }`. |
| `asset(path)` | Resolves a packaged file in `assets/` to a frame-usable URL. |
| `picture(pic)` | Resolves a stored story `Picture` to a frame-usable URL. |
| `answer(value)` / `close()` | Resolve an `inn.ui.open(...)` promise and close the frame window. |
| `post(data)` / `onMessage(handler)` | Two-way messaging with `inn.frames` in `main.js`. |
| `chat` / `on(name, handler)` | Same `ChatControls` and `Events` as `main.js`, with the same permission checks. |
| `spot(id, area)` | In a `takeover` frame, reserve `"belowHeader"`, `"aboveBox"`, or `"latestFooter"` for other addons. |

## Error codes (`InnSdkErrorCode`)

`PERMISSION_DENIED` · `VALIDATION_ERROR` · `NOT_FOUND` · `CONFLICT` · `AI_UNAVAILABLE` · `ABORTED` · `BUSY` · `LIMIT` · `TIMEOUT` · `HOST_NOT_ALLOWED` · `STATE_TOO_OLD` · `INTERNAL_ERROR`
