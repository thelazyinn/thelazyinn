---
title: Tools, views, and windows
description: Give the AI structured tools, build theme-matched views, open windows, and add full pages in SDK 0.3.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.3.0`

The Lazy Inn uses **typed tool calls** for structured AI actions and world-state updates—never scrape XML or pseudo-tags out of prose.

## Adding AI tools

Declare every tool in `manifest.json` so the user sees it on the install screen:

```json
{
  "tools": [
    {
      "name": "roll_dice",
      "label": "Roll dice",
      "description": "The AI rolls dice, such as 2d6+3 or a d20 with advantage."
    }
  ]
}
```

Then register its implementation in `main.ts`:

```ts
inn.tools.add({
  name: "roll_dice",
  parameters: {
    type: "object",
    properties: {
      sides: { type: "number", description: "Number of sides (2 to 1000)" },
      reason: { type: "string", description: "What the roll is for" },
    },
    required: ["sides"],
    additionalProperties: false,
  },
  isEnabled(story) {
    return story.settings.enableDice !== false;
  },
  async execute(args, story, run) {
    run.report({ text: "Rolling…", fraction: 0.5 });
    const sides = Math.min(1000, Math.max(2, Number(args.sides) || 20));
    const value = ((crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % sides) + 1;
    return {
      text: `Rolled d${sides}: ${value}`,
      data: { sides, value, reason: String(args.reason ?? "") },
    };
  },
});
```

### Tool capabilities in SDK 0.3.0

- **Progress & timeout reset:** call `run.report({ text, fraction, data })` while work is running. The chat shows live progress and resets the tool timeout.
- **Returning pictures:** save PNG, JPEG, or WebP bytes with `const pic = await inn.pictures.add(bytes, "image/png", "Dungeon map")` and return `{ text, pictures: [pic] }`.
- **Custom display:** by default the app renders a tidy tool pill. Set `display: "hidden"` to keep a tool out of the chat UI, or pass `display: { render(call), onAction(action, story, call) }` to render a custom interactive `View`.
- **Background work (`later`):** return an immediate `text` for the AI to continue right away plus `later: Promise<{ text?, data?, pictures? }>` to replace the result once slower work finishes.
- **Interoperability:** set `othersMayChange: true` if other addons are allowed to adjust your tool’s description, arguments, or result via `inn.change.tools` / `toolCall` / `toolResult`.
- **Schema rule:** JSON Schema `pattern` is disallowed in `parameters` (to prevent regex DoS).

## Building views (`View`)

`View` objects are plain JSON trees rendered natively by The Lazy Inn, so they automatically match all 8 looks, fonts, dark/light modes, and mobile layouts—no HTML or CSS required.

Available view nodes:

- **Content:** `text` (`normal` | `muted` | `heading` | `small`), `markdown`, `icon`, `badge`, `meter`, `progress`, `facts`, `picture`, `gallery`, `divider`
- **Interactive:** `button` (`normal` | `primary` | `quiet`), `input` (`text` | `longText` | `number` | `slider` | `toggle` | `choice` | `file`)
- **Layout:** `row`, `column`, `grid`, `card`, `fold`, `tabs`
- **Special:** `original` (only inside `draw.part` with `how: "wrap"`) and `frame` (mounts a declared custom `defineFrame` UI)

Every interactive `onPress: { action, value? }` delivers an `Action` object containing `{ action, value, inputs }`, where `inputs` holds the current values of every `input` node in the same view.

## Panels, windows, and waiting for answers

Register reusable panels with `inn.ui.panel(...)` and open them—or a custom `frame`—with `inn.ui.open(...)`:

```ts
inn.ui.panel({
  id: "confirm-choice",
  title: "Pick a path",
  render(_story, data) {
    return {
      type: "column",
      gap: "small",
      children: [
        { type: "text", text: String(data ?? "Choose what happens next:") },
        {
          type: "row",
          children: [
            { type: "button", label: "Enter the cellar", look: "primary", onPress: { action: "pick", value: "cellar" } },
            { type: "button", label: "Stay by the fire", onPress: { action: "pick", value: "fire" } },
          ],
        },
      ],
    };
  },
  onAction(action) {
    if (action.action === "pick") inn.ui.close("confirm-choice", action.value);
  },
});
```

You can call `const answer = await inn.ui.open("confirm-choice", "The trapdoor creaks.", { as: "popup" })` from a button press, command, or even **inside a running tool** to pause and wait for the user’s input.

Window modes (`options.as`):

- `"floating"` — draggable window on desktop, sheet on phone (`remember: true` restores its position with the story)
- `"popup"` — centered modal dialog
- `"side"` — side panel
- `"full"` — full-screen overlay

If a tool tries to auto-open a window during an AI reply and the user hasn’t enabled auto-open for your addon, the app shows a non-intrusive notice instead of hijacking the screen.

## Buttons, commands, settings, and pages

- **Tray & message menu buttons:** `inn.ui.button({ id, place: "tray" | "message.menu", label, icon, badge, onPress })`.
- **Slash commands:** `inn.commands.add({ name, description, usage, execute })` (can return `{ text?, view? }`; presses inside saved views go to `inn.ui.onMessageAction`).
- **Settings:** `inn.settings.define(fields)` supports `text`, `longText`, `number`, `toggle`, `choice`, `secret`, and `server`. Add `perStory: true` on non-secret/non-server fields to expose them in each story’s **Add-ons** tab with per-story overrides.
- **Standalone pages:** include `"page"` in `manifest.json`’s `worksIn` and call `inn.pages.add({ id, title, icon, render, onAction })` (or `frame: "my-frame"`) to add a dedicated workspace under the **Addons** tab—just like the bundled **Preset Smith** addon (`thelazyinn.preset-smith`).
