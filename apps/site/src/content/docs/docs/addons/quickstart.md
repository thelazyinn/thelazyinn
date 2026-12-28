---
title: Build an addon in 10 minutes
description: Create, bundle, zip, and install your first addon with @thelazyinn/sdk.
---

> **Applies to:** `@thelazyinn/sdk` (`MIT` license, zero runtime dependencies)

Every addon in The Lazy Inn—including the three bundled ones—is a small `.zip` package containing a `manifest.json` and an ES module `main.js`. You can build and install your own in a few minutes.

## 1. Set up a project

The fastest way to start is the official GitHub template repository:

- Click **Use this template** on [`thelazyinn/addon-template`](https://github.com/thelazyinn/addon-template), then run `npm install && npm run build`. It comes pre-wired with TypeScript, `esbuild`, cross-platform `.zip` packaging, GitHub Releases CI, and an `AGENTS.md` for AI coding tools.

Or create a folder from scratch and install `@thelazyinn/sdk` plus a bundler such as `esbuild` (to compile TypeScript into a single `main.js` file):

```bash
mkdir pocket-dice && cd pocket-dice
npm init -y
npm install @thelazyinn/sdk
npm install -D esbuild typescript
```

## 2. Write `manifest.json`

Create `manifest.json` at the root of the project. This example is taken directly from [`packages/sdk/examples/dice`](https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk/examples/dice):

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

Key fields:

- `id` — reverse-domain identifier (`a-z`, `0-9`, `.`, `-`, 2–64 chars). Never start with `thelazyinn.` (reserved for bundled addons).
- `sdkVersion` — semver range matched against the SDK version (while pre-1.0, `^0.5.0` matches `0.5.x`). The app also still runs addons written for `^0.3.0` and `^0.4.0`.
- `worksIn` — `["story"]`, `["page"]`, or both. An addon without `"story"` never runs inside stories.
- `permissions` — omit if your addon does not need any. Slash commands only read their own arguments, so Pocket Dice asks for **zero permissions**.

## 3. Write `main.ts`

Export `defineAddon({ register(inn) { ... } })` as the default export:

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "d",
      description: "Roll one die",
      usage: "/d 20",
      execute(args) {
        const sides = Number(args.trim() || 6);
        if (!Number.isInteger(sides) || sides < 2 || sides > 1000) {
          return { text: "Pick a die between 2 and 1000 sides, such as /d 20." };
        }
        const roll = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % sides;
        return {
          text: `d${sides}: ${roll + 1}`,
          view: { type: "badge", text: String(roll + 1), tone: "accent" },
        };
      },
    });
  },
});
```

`register(inn)` runs once when the addon starts and must finish within **10 seconds**.

## 4. Bundle and zip

The Lazy Inn loads `main.js` as a standalone ES module with no `node_modules` directory, so bundle `@thelazyinn/sdk` (and any small browser-safe helper you use) into `dist/main.js`:

```bash
npx esbuild main.ts --bundle --format=esm --outfile=dist/main.js
cp manifest.json dist/manifest.json
(cd dist && zip -r ../pocket-dice.zip manifest.json main.js)
```

## 5. Install and test in The Lazy Inn

1. Open The Lazy Inn (web, desktop, or Android).
2. Go to the **Addons** tab and choose **Install from file**.
3. Pick `pocket-dice.zip` and review the permission screen (none required for Pocket Dice).
4. Open any story, type `/d 20` in the message box, and send.

## Next steps

- Learn how the sandbox, permissions, branching state, and limits work in [How addons work](/docs/addons/how-it-works).
- Add AI tools, floating windows, and interactive views in [Tools, views, and windows](/docs/addons/tools-and-windows).
- Draw custom story chrome, message looks, or full-stage takeovers in [Drawing, hooks, and presets](/docs/addons/drawing-and-hooks).
