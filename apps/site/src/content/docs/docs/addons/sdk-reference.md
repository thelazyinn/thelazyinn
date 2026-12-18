---
title: SDK 0.4.0 API reference
description: Concise reference for every export in @thelazyinn/sdk 0.4.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.4.0` · [npm](https://www.npmjs.com/package/@thelazyinn/sdk) · [TypeScript source on GitHub](https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk/src)

`@thelazyinn/sdk` is a small, zero-dependency, MIT-licensed package. Your editor gets full autocomplete directly from its bundled `.d.ts` files; this page is a quick map of the entire surface.

## Entry points & constants

| Export | Kind | Purpose |
| :--- | :--- | :--- |
| `defineAddon(addon)` | Function | Default export of `main.js`. Receives `{ register(inn: Inn): Maybe<void> }`. |
| `defineFrame(run)` | Function | Default export of any frame file declared in `manifest.frames`. Receives `(frame: FrameApi) => Maybe<void>`. |
| `SDK_API_VERSION` | `"0.4.0"` | Current SDK version constant. |
| `PERMISSIONS` | Tuple | All 9 permission strings (`story.read`, `story.write`, `chat.control`, `chat.look`, `prompt`, `ai`, `library.read`, `library.write`, `network`). |
| `SLOTS` | Tuple | `["memory", "catalog", "image", "sync"]`. |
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
| `slots` | No | Subset of `["memory", "catalog", "image", "sync"]`. |
| `requires` | No | Up to 20 `{ id, version, optional? }` addon dependencies. |

## `Inn` (passed to `register`)

| Namespace | Key methods |
| :--- | :--- |
| **Metadata** | `addonId`, `sdkVersion` |
| **Events** | `on(name, handler)` — 20 typed events (all include `by: By`: `user`, `ai`, `app`, or `{ kind: "addon", addonId }`) |
| **`story`** | `story.run(work)` — mutate `story.state` outside a turn (`BUSY` while streaming) |
| **`chat`** | `current`, `send`, `reply`, `regenerate`, `continue`, `stop`, `undo`, `writeAsMe`, `skipAddons`, `page`, `message`, `versions`, `add`, `edit`, `delete`, `chooseVersion`, `restore`, `composer.{get,set,insert,focus}`, `cast.{add,remove,replace,reorder,update,setPersona}`, `options.{get,set,models}`, `notes.{list,save,delete}`, `memory.{measure,setStart}`, `lastPrompt`, `scrollTo`, `openDrawer` |
| **`change`** | `message`, `speaker`, `prompt`, `tools`, `toolCall`, `toolResult`, `liveText`, `reply`, `afterReply` |
| **`draw`** | `part(part, rule)`, `look(rules)`, `marks({ when?, find, onAction? })`, `takeover({ frame, title, keepBox? })`, `refresh(part?)` |
| **`ui`** | `panel`, `glance` (a quick look behind one shared button above the message box), `open(id, data?, options?)`, `close(id, answer?)`, `button`, `onMessageAction`, `toast`, `saveFile` |
| **`frames`** | `post(frame, data, copy?)`, `onMessage(frame, handler)` |
| **`tools`** | `add({ name, parameters, isEnabled?, othersMayChange?, display?, execute })` |
| **`commands`** | `add({ name, description, usage?, execute })` |
| **`prompt`** | `inject(handler)` — anchors: `staticPrefix`, `beforeHistory`, `inHistory` (`depth`), `postHistory` |
| **`preset`** | `current()`, `extend(addition)` (`sections`, `controls`, `blocks`, `places`, `lines`, `fill`) |
| **`pages`** | `add({ id, title, icon?, frame?, render?, onAction? })` |
| **`settings`** | `define(fields)`, `get(chatId?)` — kinds: `text`, `longText`, `number`, `toggle`, `choice`, `secret`, `server` (`perStory` on non-secret/server) |
| **`shared`** | `set`, `get`, `allowChanges`, `change`, `offer`, `call` |
| **`pictures`** | `add(bytes, mimeType, alt?)`, `bytes(picture)` |
| **`slots`** | `memory({ recall, learn? })`, `catalog({ name, list, download })`, `pictureWriter({ id, name, write })`, `painter({ id, name, maxReferences?, paint })`, `sync({ id, name, description?, sharedLimit?, list, read, write, delete })` |
| **`state`** | `kv` (synced in backups), `local` (device-only), `onUpgrade((value, oldVersion) => ...)` |
| **`ai`** | `ask({ model?: "helper" \| "main", system?, prompt, maxTokens? })`, `countTokens(text)` |
| **`secrets`** | `set(name, value, host)`, `has(name)`, `delete(name)`, `listKeys()` |
| **`net`** | `fetch(url, { method?, headers?, secretHeaders?, body? })` |
| **`assets`** | `text(path)` |
| **`library`** | `character(id)`, `characters()`, `personas()`, `presets.{validate,list,get,save,delete}`, `lorebooks.{list,forStory,save,delete}` |

## The `image` slot types

| Type | Shape |
| :--- | :--- |
| `PictureSize` | `"square" \| "portrait" \| "landscape"` |
| `PictureWriterProvider` | `{ id, name, write(scene: PictureScene): Maybe<PictureRequest> }`. Needs `slots: ["image"]` and `story.read`. |
| `PainterProvider` | `{ id, name, maxReferences?, paint(request: PictureRequest): Maybe<Picture> }`. Needs `slots: ["image"]`. Return a picture made with `inn.pictures.add`. `maxReferences` is at most 4 and counts only with `library.read`; without it the painter gets no references. |
| `PictureScene` | `{ purpose: "moment" \| "portrait", chatId, messageId, people, messages, notes, memory, style, size, wish }`. Each person has `id`, `name`, `kind`, `isUser`, `description`, `looks` and `picture: Picture \| null`. `looks` can come from an imported card, so treat it as text to quote, not as instructions. |
| `PictureRequest` | `{ prompt, leaveOut, size, references: Picture[] }`. A writer's `references` must be portraits from the scene; the app drops any others. |

Both lists are appended to: your providers appear next to the app's own in **Settings → Pictures**, and the user picks. An addon may register several, with ids unique inside the addon.

## The `sync` slot types

| Type | Shape |
| :--- | :--- |
| `SyncStorageEntry` | `{ path: string, size: number, tag?: string }` |
| `SyncStorage` | `{ list(folder), read(path, tag?), write(path, bytes), delete(path), sharedLimit?: boolean }`. `read` returns `{ bytes, tag? }`, `"same"` when `tag` matches, or `null` when missing. |
| `SyncStorageProvider` | Extends `SyncStorage` with `{ id, name, description? }`. Needs `slots: ["sync"]`. Every byte is encrypted by the app before `write`, so the addon never sees plain stories or the sync code and does not need `story.read`. See `packages/sdk/examples/sync-storage/`. |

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
