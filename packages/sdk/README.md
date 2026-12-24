# `@thelazyinn/sdk`

The public, **MIT-licensed** SDK for writing addons for **THE LAZY INN**. It has no dependencies and no peer dependencies.

An addon adds tools the AI can use, text for the AI's prompt, slash commands, buttons, cards and panels. It runs in its own sandbox, with no network and no page, and asks the user for each permission it needs.

## Install

```bash
pnpm add -D @thelazyinn/sdk esbuild
```

## An addon in three files

`manifest.json`

```json
{
  "id": "com.example.dice",
  "name": "Pocket Dice",
  "version": "1.0.0",
  "sdkVersion": "^0.5.0",
  "worksIn": ["story"],
  "description": "Type /d 20 to roll a die in your story.",
  "icon": "lucide:dices"
}
```

`src/index.ts`

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "d",
      description: "Roll one die",
      execute: (args) => ({ text: `You rolled ${1 + Math.floor(Math.random() * Number(args || 6))}` }),
    });
  },
});
```

Build one ES module with the SDK inside it, then zip it with the manifest:

```bash
esbuild src/index.ts --bundle --format=esm --target=es2022 --outfile=main.js
zip my-addon.zip manifest.json main.js
```

The package is `manifest.json`, `main.js`, and optionally `assets/`, `chatCss`, `fonts`, and `frames`. `main.js` must be a single file with no imports. More in [`examples/`](./examples).

## What `register(inn)` can do

| Call | Needs | What it does |
| :--- | :--- | :--- |
| `inn.tools.add` | tool listed in the manifest | A tool the AI can call. Can open windows or finish later. |
| `inn.commands.add` | nothing | A slash command, such as `/roll 2d6`. |
| `inn.prompt.inject` | `prompt` | Adds text to what the AI is told, at an anchor. |
| `inn.preset.extend` | `prompt` | Layers sections, switches, blocks, or line edits onto presets cleanly. |
| `inn.change.message`, `reply` | `prompt` and `story.read` | Change what the user wrote, or a finished reply, before it is saved. |
| `inn.change.speaker` | `prompt` | Choose who speaks next. |
| `inn.change.liveText` | `chat.look` and `story.read` | Change how a reply looks while it arrives. |
| `inn.change.afterReply` | `story.read` | Do something after a reply is saved. |
| `inn.draw.*`, `inn.ui.*`, `inn.pages.add` | `chat.look` (for looks/marks/takeovers) | Tray buttons, header/message/composer parts, windows, and Addons pages drawn cleanly as `View` data or sandboxed `frames`. |
| `inn.slots.catalog` | slot listed in the manifest | Adds a source to Discover. |
| `inn.ai.ask`, `decide` | `ai` | Ask a model for text, or let one pick between fixed options. |
| `inn.ai.picture`, `readAloud` | `ai` | Ask the app to illustrate a message or read it aloud, with the models the user chose. |
| `inn.on` | `story.read` (for story events) | Events (`story.opened`, `reply.ended`, `window.closed`, `library.changed`, ...). |
| `inn.state` | nothing | `kv` (in backups), `local` (this device), `onUpgrade` (`stateVersion`). Per-story state lives in `story.state`. |
| `inn.net`, `inn.library.*`, `inn.chat` | see below | Calls to the app. |

Every call returns a function that removes it. `register` must finish within 10 seconds.

## Permissions

Declare them in `manifest.json` under `permissions`. The user approves each one when installing.

| Permission | The user is told |
| :--- | :--- |
| `story.read` | Read the stories you open |
| `story.write` | Change your stories |
| `chat.control` | Use the chat for you. This can cost money |
| `chat.look` | Change how the chat looks |
| `prompt` | Shape what the AI is told |
| `ai` | Ask your AI models, also for pictures and reading aloud. This can cost money |
| `library.read` | Read your presets, lorebooks, characters and personas |
| `library.write` | Change or delete your presets and lorebooks |
| `network` (with `hosts`) | Connect to: (sites) |

Also shown to the user: the tools, slots, frames, and required add-ons in the manifest. Without `story.read`, tools and commands get only their own arguments and who is in the story. Without `library.write`, `inn.library.presets.save` asks the user to keep one new preset. If an addon can read your story or library and can also reach the network or draw its own frames, the user is warned.

## Views

Panels, cards and tool or command results are drawn by the app from a `View`:

```ts
{ type: "column", children: [
  { type: "text", text: "Mira", style: "heading" },
  { type: "meter", label: "HP", value: 12, max: 20, tone: "good" },
  { type: "input", name: "amount", label: "Amount", kind: "number" },
  { type: "button", label: "Heal", action: "heal", value: { by: 2 } },
] }
```

Types: `text`, `badge`, `meter`, `facts`, `image` (from your package), `button`, `input` (`text`, `longText`, `number`, `toggle`, `choice`, `file`) and the containers `row`, `column`, `section`. Text is always plain text. A button press calls `onAction({ action, value, inputs }, story)`, where `inputs` holds the current value of every input in the view. The app draws again after an action, when your state changes, and after `inn.ui.refresh()`.

## State

`story.state` holds one value per place in the story. Undo, swipes and branches bring older values back. Changes made in a tool, command or hook are saved together with the reply. `inn.state.kv` and `inn.state.local` hold other data. Raise `stateVersion` in the manifest when a saved value changes shape, and register `inn.state.onUpgrade`.

## Limits

- A view has at most 500 parts and 8 levels. A `file` input hands over up to 10 MB.
- Time: `prompt.inject` 2 s (no `ai` or `net`), `preTurn` 30 s, tools 60 s, `postTurn` 120 s.
- Prompt text: 2,000 tokens per addon and 8,000 in all, unless the user raises it. Whole injections are left out, lowest priority first.
- Up to 8 rounds of tool calls per turn. Tool schemas may not use `pattern`.
- Storage: 256 KB per story position, 1 MB per value elsewhere, 50 MB in all.
- AI calls: 10 per turn, 60 calls or 300,000 tokens per hour, unless the user raises it. A picture counts as 30,000 tokens, and reading aloud as 5 for each letter.
- A package is at most 5 MB zipped, 20 MB unpacked, 500 files.
- Failures never stop a reply. Three failures in ten minutes turn the addon off.

## Errors

Failed calls throw `InnSdkError`. Check its `code` (`PERMISSION_DENIED`, `VALIDATION_ERROR`, `LIMIT`, `TIMEOUT`, `AI_UNAVAILABLE` ...), not `instanceof`.

## Presets

`inn.library.presets.validate(raw)` checks a `lazyinn-preset/v1` preset and returns issues with paths. The preset types are exported as `PresetV1`, `PresetAddition`, and friends.

## Versions

`SDK_API_VERSION` follows semver, and your manifest's `sdkVersion` is a range such as `^0.5.0`. The app also takes addons made for `^0.3.0` and `^0.4.0`. The app refuses an addon whose range doesn't match. Until 1.0 a minor version may break addons. New optional fields and calls are minor; removing or tightening something is major.

## License

MIT, see [LICENSE](./LICENSE). Addons built with the SDK may use any license.
