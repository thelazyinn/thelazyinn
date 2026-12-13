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
  "sdkVersion": "^0.2.0",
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

The package is `manifest.json`, `main.js`, and optionally `assets/`, `panel.js` and `panel.css`. `main.js` must be a single file with no imports. More in [`examples/`](./examples).

## What `register(inn)` can do

| Call | Needs | What it does |
| :--- | :--- | :--- |
| `inn.tools.add` | tool listed in the manifest | A tool the AI can call. Can show a `view`. |
| `inn.commands.add` | nothing | A slash command, such as `/roll 2d6`. |
| `inn.prompt.inject` | `prompt` | Adds text to what the AI is told, at an anchor. |
| `inn.hooks.preTurn` / `postTurn` | `prompt` / `chat:read` | Run before a reply (can pick the speaker or stop it) and after it. |
| `inn.ui.button`, `card`, `panel`, `settings` | nothing | Things the app draws from your data. |
| `inn.slots.memory`, `catalog` | slot listed in the manifest | Replace how long stories are remembered, or add a source to Discover. |
| `inn.events.on` | nothing | `story:opened`, `story:changed`, `lorebooks:changed`, `settings:changed`. |
| `inn.state` | nothing | `kv` (in backups), `local` (this device). Per-story values live in `story.state`. |
| `inn.ai`, `inn.net`, `inn.presets`, `inn.lorebooks`, `inn.chats` | see below | Calls to the app. |

Every call returns a function that removes it. `register` must finish within 10 seconds.

## Permissions

Declare them in `manifest.json` under `permissions`. The user approves each one when installing.

| Permission | The user is told |
| :--- | :--- |
| `chat:read` | Read each story you open, and its characters |
| `chat:write` | Add messages to the story you have open, marked with the addon's name |
| `prompt` | Change what the AI is told, choose who speaks, or stop a reply |
| `ai:helper`, `ai:main` | Ask your helper or main model. This can cost money |
| `lorebooks:read`, `lorebooks:write` | Read your lorebooks / change or delete them |
| `presets:read`, `presets:write` | Read your presets / change or delete them |
| `network` (with `hosts`) | Connect to the listed sites |

Also shown to the user: the tools, slots and self-drawn panel in the manifest. Without `chat:read`, tools and commands get only their own arguments and who is in the story. Without `presets:write`, `inn.presets.save` asks the user to keep one new preset. If an addon can read your story and can also reach the network, the user is warned.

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
- AI calls: 10 per turn, 60 calls or 300,000 tokens per hour, then the app asks the user.
- A package is at most 5 MB zipped, 20 MB unpacked, 500 files.
- Failures never stop a reply. Three failures in ten minutes turn the addon off.

## Errors

Failed calls throw `InnSdkError`. Check its `code` (`PERMISSION_DENIED`, `VALIDATION_ERROR`, `LIMIT`, `TIMEOUT`, `AI_UNAVAILABLE` ...), not `instanceof`.

## Presets

`inn.presets.validate(raw)` checks a `lazyinn-preset/v1` preset and returns issues with paths. The preset types are exported as `PresetV1` and friends.

## Versions

`SDK_API_VERSION` follows semver, and your manifest's `sdkVersion` is a range such as `^0.2.0`. The app refuses an addon whose range doesn't match. Until 1.0 a minor version may break addons. New optional fields and calls are minor; removing or tightening something is major.

## License

MIT, see [LICENSE](./LICENSE). Addons built with the SDK may use any license.
