---
title: Drawing, hooks, and presets
description: Customize the chat UI, run custom frames or full-stage takeovers, intercept replies, and extend presets in SDK 0.3.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.3.0`

## Example: Mood Card (`draw.part` + branching state)

From [`packages/sdk/examples/mood-card`](https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk/examples/mood-card)—a small addon that renders a mood bar above the message box and stores the current mood in `story.state` so undo, swipes, and branches roll it back automatically:

```ts
import { defineAddon, type View } from "@thelazyinn/sdk";

const MOODS = ["calm", "playful", "tense"];

export default defineAddon({
  register(inn) {
    inn.draw.part("chat.aboveBox", {
      how: "after",
      render(story): View {
        const mood = story.state.get<string>() ?? MOODS[0] ?? "calm";
        return {
          type: "row",
          children: [
            { type: "text", text: "Mood" },
            { type: "badge", text: mood, tone: "accent" },
            ...MOODS.filter((other) => other !== mood).map(
              (other): View => ({
                type: "button",
                label: other,
                onPress: { action: "set", value: other },
              }),
            ),
          ],
        };
      },
      onAction(action, story) {
        if (
          action.action === "set" &&
          typeof action.value === "string" &&
          MOODS.includes(action.value)
        ) {
          story.state.set(action.value);
          inn.draw.refresh("chat.aboveBox");
        }
      },
    });
  },
});
```

## Drawing into the 17 chat parts

With `chat.look` permission (or using `chat.aboveBox` / `chat.belowHeader` chrome), `inn.draw.part(part, rule)` lets you place, wrap, replace, or hide 17 parts of the chat:

- **Stage chrome:** `chat.background`, `chat.header`, `chat.belowHeader`, `chat.aboveBox`, `chat.box`
- **Message anatomy:** `message`, `message.name`, `message.portrait`, `message.body`, `message.picture`, `message.footer`, `message.actions`, `message.versions`
- **Live reply states:** `reply.thinking`, `reply.waiting`, `reply.tool`, `reply.problem`

Each rule specifies `how: "before" | "after" | "wrap" | "replace" | "hide"` and an optional declarative `when` filter (`role`, `participantId`, `characterId`, `isLatest`, `tool`, `addonId`) so the app skips off-screen and non-matching messages without waking your worker. Call `inn.draw.refresh(part?)` when your state changes outside an action.

## Message looks, marks, and scoped CSS

- **`inn.draw.look(rules)`:** the fastest way to restyle messages—set `background`, `text`, `border`, `corners`, `padding`, `font` (from `manifest.fonts` or built-in reading fonts), `textSize`, `align`, `width`, `showPortrait`, `showName`, or a 9-slice `frame: { asset, slice }`.
- **`inn.draw.marks({ when, find, onAction })`:** highlight, blur, style, tooltip, or make interactive UTF-16 ranges inside message text without altering the stored message.
- **`chatCss` in `manifest.json`:** ship a `.css` file (requires `chat.look`). The app parses it via `CSSStyleSheet` and scopes it strictly to the chat container so it can never break app navigation or settings.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // Style assistant messages with a bundled font and a 9-slice parchment frame:
    inn.draw.look([
      {
        when: { role: "assistant" },
        look: {
          font: "Story Serif", // Declared in manifest.fonts
          corners: 14,
          padding: 16,
          frame: { asset: "assets/parchment-frame.png", slice: 24 },
        },
      },
    ]);

    // Wrap the latest assistant message's body without replacing it:
    inn.draw.part("message.body", {
      how: "wrap",
      when: { role: "assistant", isLatest: true },
      render() {
        return {
          type: "column",
          gap: "small",
          children: [
            { type: "original" },
            { type: "text", text: "Latest reply", style: "small" },
          ],
        };
      },
    });

    // Blur ||spoiler|| ranges non-destructively and reveal them on tap:
    inn.draw.marks({
      when: { role: "assistant" },
      find(text) {
        const marks = [];
        for (const match of text.matchAll(/\|\|([^|]+)\|\|/g)) {
          const start = match.index ?? 0;
          marks.push({
            start,
            end: start + match[0].length,
            style: { blur: true, tone: "accent" as const },
            tip: "Tap to reveal spoiler",
            onPress: { action: "reveal", value: match[1] ?? "" },
          });
        }
        return marks;
      },
      onAction(action) {
        if (action.action === "reveal") inn.ui.toast(String(action.value ?? ""));
      },
    });
  },
});
```

## Custom frames and full-stage takeover

For rich interactive visuals—such as 3D dice, maps, character sheets, or a visual-novel stage—declare a frame in `manifest.json`:

```json
{
  "frames": [
    { "id": "stage", "file": "stage.js", "css": "stage.css", "wasm": false }
  ]
}
```

Set `wasm: true` only if the frame compiles WebAssembly. Each frame runs in a sandboxed iframe and exports `defineFrame(frame => { ... })`:

```ts
import { defineFrame } from "@thelazyinn/sdk";

export default defineFrame((frame) => {
  const root = document.createElement("div");
  root.textContent = `Theme mode: ${frame.theme.mode}`;
  document.body.append(root);

  frame.onMessage((msg) => {
    root.textContent = String(msg);
  });
  frame.post({ ready: true });
});
```

Mount a frame in three ways:

1. Inside any `View` via `{ type: "frame", frame: "stage", data, height }`
2. As a window via `inn.ui.open("stage", data, { as: "floating" })` or page via `inn.pages.add({ id: "my-page", title: "My Page", frame: "stage" })`
3. As a full chat stage via `inn.draw.takeover({ frame: "stage", title: "Visual Novel", keepBox: true })` (the user picks which takeover addon is active per story, and you can call `frame.spot("belowHeader" | "aboveBox" | "latestFooter", rect)` to reserve space for other addons’ bars).

Frames can load packaged fonts, audio, and images via `frame.asset("assets/...")`, display stored story pictures via `await frame.picture(pic)`, subscribe to `frame.on(...)`, and call `frame.chat.*` under the same permission checks as `main.js`.

## Hooks (`inn.change.*`) and chat controls (`inn.chat.*`)

Register lifecycle hooks (executed in the user’s addon order):

- `change.message(msg, story)` — inspect, rewrite, or `{ cancel: "reason" }` the user’s message before it is saved (if cancelled, the user’s draft stays in the composer).
- `change.speaker(speakerId, story)` — pick which participant speaks next in group scenes.
- `change.prompt(parts, story, { isPreview })` — replace, remove, or insert prompt parts (parts added by other addons are readable, never editable).
- `change.tools`, `change.toolCall`, `change.toolResult` — filter or wrap your own tools (and other addons’ tools that opt in with `othersMayChange: true`).
- `change.liveText(text)` — fast screen-only transform while a reply streams.
- `change.reply(text, story, { index, count })` — transform each reply text piece before final save (the app always preserves the original so users can restore it).
- `change.afterReply(story)` — run post-reply updates such as trackers or summaries.

For direct chat actions (`chat.control` / `story.write`), use `inn.chat.send`, `reply`, `regenerate`, `continue`, `stop`, `undo`, `add`, `edit`, `delete`, `restore`, `composer.*`, `cast.*`, `options.*`, `notes.*`, `memory.*`, and `lastPrompt()`.

## Prompt injections and extending presets

- **`inn.prompt.inject(handler)`** (needs `prompt`): return `PromptInjection[]` anchored at `{ zone: "staticPrefix" }`, `{ zone: "beforeHistory" }`, `{ zone: "inHistory", depth }`, or `{ zone: "postHistory" }`. Place stable instructions in `staticPrefix` to maximize provider prompt-cache hits.
- **`inn.preset.extend(addition)`** (needs `prompt`): layer new sections, controls, prompt blocks, placement rules (`places`), dynamic `fill(story, values)` blocks, or `lines` edits (`append` | `prepend` | `replace` | `hide`) onto the active preset—without duplicating or overwriting the user’s preset file. Addon-added control/block IDs are automatically prefixed with `<addonId>/<id>`.
- **Slots (`inn.slots`):** implement `inn.slots.memory(provider)` (requires `slots: ["memory"]`) to replace built-in long-story memory, `inn.slots.catalog(provider)` (requires `slots: ["catalog"]`) to add a new source to **Discover**, `inn.slots.pictureWriter(provider)` / `inn.slots.painter(provider)` (require `slots: ["image"]`) to add a scene writer or a painter to **Settings → Pictures**, or `inn.slots.sync(provider)` (requires `slots: ["sync"]`) to add an encrypted storage backend to **Settings → Sync**.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // 1. Cache-friendly prompt injection:
    inn.prompt.inject((story) => [
      {
        id: "narration-rules",
        anchor: { zone: "staticPrefix" },
        content: "Keep sensory details crisp and stay in character.",
        priority: 80,
      },
      {
        id: "scene-reminder",
        anchor: { zone: "inHistory", depth: 2 },
        content: `Current scene mood: ${story.state.get<string>() ?? "calm"}.`,
        maxTokens: 120,
      },
    ]);

    // 2. Extend every preset with a toggle + dynamic prompt block:
    inn.preset.extend({
      id: "noir-extension",
      sections: [
        {
          id: "noir",
          title: "Noir atmosphere",
          controls: [
            {
              id: "rain",
              type: "toggle",
              label: "Always raining",
              defaultValue: true,
              prompt: "A steady night rain taps against the windows.",
            },
          ],
        },
      ],
      blocks: [
        {
          id: "weather-note",
          name: "Weather note",
          prompt: "",
        },
      ],
      places: {
        rain: { at: "beforeStory" },
        "weather-note": { depth: 1 },
      },
      fill(_story, values) {
        return {
          "weather-note": values.rain ? "Mention the rain subtly when the scene shifts." : "",
        };
      },
    });
  },
});
```

See full examples of `inn.change.*` hooks, `inn.chat.*` controls, `takeover` + `frame.spot`, `inn.library`, and `inn.slots` in the [SDK 0.3.0 Examples cookbook](/docs/addons/examples).
