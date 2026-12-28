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

### Tool capabilities in SDK 0.5.0

- **Progress & timeout reset:** call `run.report({ text, fraction, data })` while work is running. The chat shows live progress and resets the tool timeout.
- **Returning pictures:** save PNG, JPEG, or WebP bytes with `const pic = await inn.pictures.add(bytes, "image/png", "Dungeon map")` and return `{ text, pictures: [pic] }`.
- **Custom display:** by default the app renders a tidy tool pill. Set `display: "hidden"` to keep a tool out of the chat UI, or pass `display: { render(call), onAction(action, story, call) }` to render a custom interactive `View`.
- **Background work (`later`):** return an immediate `text` for the AI to continue right away plus `later: Promise<{ text?, data?, pictures? }>` to replace the result once slower work finishes.
- **Interoperability:** other addons can’t change your tool. Offer them a value or an action with `inn.shared`.
- **Schema rule:** JSON Schema `pattern` is disallowed in `parameters` (to prevent regex DoS).

Here is a tool that uses custom interactive `display`, saves an image via `inn.pictures.add`, and finishes slower work asynchronously via `later`:

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.tools.add({
      name: "sketch_scene",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string", description: "What to sketch" },
        },
        required: ["subject"],
        additionalProperties: false,
      },
      display: {
        render(call) {
          if (call.status === "running" || call.status === "starting") {
            return {
              type: "progress",
              text: call.progress?.text ?? "Sketching…",
              fraction: call.progress?.fraction,
            };
          }
          return {
            type: "card",
            title: String(call.args.subject ?? "Sketch"),
            children: [
              { type: "text", text: call.result?.text ?? "" },
              ...(call.result?.pictures?.length
                ? [{ type: "gallery" as const, pictures: call.result.pictures }]
                : []),
              {
                type: "button",
                label: "Save copy",
                look: "quiet",
                onPress: { action: "save" },
              },
            ],
          };
        },
        async onAction(action, _story, call) {
          const pic = call.result?.pictures?.[0];
          if (action.action === "save" && pic) {
            await inn.ui.saveFile({ name: "sketch.png", picture: pic });
            inn.ui.toast("Saved sketch.");
          }
        },
      },
      async execute(args, _story, run) {
        const subject = String(args.subject ?? "tavern");
        run.report({ text: `Queueing ${subject}…`, fraction: 0.25 });

        return {
          // The AI gets this immediately so the reply doesn't block.
          text: `Started sketching "${subject}".`,
          // When this resolves, the app swaps in the final text and picture.
          later: (async () => {
            const res = await inn.net.fetch("https://api.example.com/sketch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              secretHeaders: { Authorization: "sketch_api_key" },
              body: JSON.stringify({ subject }),
            });
            const pic = await inn.pictures.add(res.bytes(), "image/png", subject);
            return { text: `Finished sketch of ${subject}.`, pictures: [pic] };
          })(),
        };
      },
    });
  },
});
```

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

- `"floating"` — a window beside the story on desktop, which people can drag anywhere; on a phone, a page in the strip above the message box, which people unfold in place (`remember: true` opens it again with the story). The app may make it narrower than you asked, down to 240 pixels, and shorter on a phone, so let the content wrap. The title, close button and placement belong to the app
- `"popup"` — centered modal dialog
- `"side"` — side panel
- `"full"` — full-screen overlay

If a tool tries to auto-open a window during an AI reply and the user hasn’t enabled auto-open for your addon, the app shows a non-intrusive notice instead of hijacking the screen.

## Buttons, commands, settings, and pages

- **Tray & message menu buttons:** `inn.ui.button({ id, place: "tray" | "message.menu", label, icon, badge, onPress })`.
- **Slash commands:** `inn.commands.add({ name, description, usage, execute })` (can return `{ text?, view? }`; presses inside saved views go to `inn.ui.onMessageAction`).
- **Settings:** `inn.settings.define(fields)` supports `text`, `longText`, `number`, `toggle`, `choice`, `secret`, and `server`. Add `perStory: true` on non-secret/non-server fields to expose them in each story’s **Add-ons** tab with per-story overrides.
- **Standalone pages:** include `"page"` in `manifest.json`’s `worksIn` and call `inn.pages.add({ id, title, icon, render, onAction })` (or `frame: "my-frame"`) to add a dedicated workspace under the **Addons** tab.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // General + per-story + secret + user-entered server settings:
    inn.settings.define([
      { kind: "toggle", name: "autoRoll", label: "Auto-roll on combat", value: true, perStory: true },
      { kind: "number", name: "bonus", label: "Default modifier", value: 0, min: -10, max: 10, perStory: true },
      { kind: "secret", name: "sketch_api_key", label: "Sketch API key", host: "api.example.com" },
      { kind: "server", name: "localEndpoint", label: "Home server URL" },
    ]);

    // Button in the composer tray + button in each message's overflow menu:
    inn.ui.button({
      id: "open-sheet",
      place: "tray",
      label: "Party sheet",
      icon: "lucide:scroll-text",
      onPress: async () => {
        await inn.ui.open("party-sheet", undefined, { as: "floating", remember: true, width: 380 });
      },
    });

    inn.ui.button({
      id: "bookmark-msg",
      place: "message.menu",
      label: "Bookmark moment",
      icon: "lucide:bookmark",
      onPress(story) {
        if (story.messageId) inn.ui.toast(`Bookmarked ${story.messageId}`);
      },
    });
  },
});
```

See more interactive form views, `action.inputs`, and standalone pages in the [SDK 0.3.0 Examples cookbook](/docs/addons/examples).
