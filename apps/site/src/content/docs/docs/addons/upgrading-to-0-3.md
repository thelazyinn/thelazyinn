---
title: Upgrading addons from 0.2 to 0.3
description: Breaking changes and migration checklist when moving an addon from SDK 0.2 to SDK 0.3.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.3.0`

SDK `0.3.0` is a pre-1.0 minor release with breaking changes. Existing `0.2` addons stay installed in the user’s database (preserving their saved data) with status **Needs an update** until an updated `0.3.0` package is installed.

## Checklist of changes

### 1. Update `manifest.json`

- Bump `"sdkVersion": "^0.3.0"`.
- Add `"worksIn"` (`["story"]`, `["page"]`, or `["story", "page"]`). An addon without `"story"` will not load inside stories.
- Review the **9 permissions**: `story.read`, `story.write`, `chat.control`, `chat.look`, `prompt`, `ai`, `library.read`, `library.write`, `network`.
  - Add `"chat.look"` if you use `inn.draw.*` or `chatCss`.
  - Add `"chat.control"` if you drive the chat or composer.
- Replace any single-panel custom HTML setup with explicit `"frames": [{ "id", "file", "css?", "wasm?" }]` entries.
- If your `story.state` shape changed, increment `"stateVersion"` (e.g. `2`) and register `inn.state.onUpgrade((value, oldVersion) => ...)`.

### 2. Switch entry helpers

- `main.ts` now exports `defineAddon({ register(inn) { ... } })`.
- Each frame module exports `defineFrame((frame) => { ... })`.

### 3. Update tools, drawing, and hooks

- **Tools:** `execute(args, story, run)` now receives `run` (`ToolRun`) with `run.report(progress)` to report progress and reset timeouts. Return `pictures` (created via `inn.pictures.add`) and optional `later` promises for background completion. Use `display: "hidden"` or `display: { render, onAction }` to customize tool cards.
- **Drawing:** Use `inn.draw.part(part, rule)` across the 17 parts, `inn.draw.look(rules)` for lightweight message styling, `inn.draw.marks(...)` for non-destructive inline highlights, and `inn.draw.takeover(...)` for full-stage frames.
- **Hooks:** Lifecycle transforms live under `inn.change.*` (`message`, `speaker`, `prompt`, `tools`, `toolCall`, `toolResult`, `liveText`, `reply`, `afterReply`).
- **Presets & pages:** Extend active presets cleanly with `inn.preset.extend(...)` and register top-level addon workspaces with `inn.pages.add(...)`.
- **Events:** Every `inn.on(...)` payload now carries `by` (`user` | `ai` | `app` | `{ kind: "addon", addonId }`) so you can ignore your own changes.
- **State outside turns:** Use `inn.story.run(async (story) => ...)` to update `story.state` from an event or frame message.
