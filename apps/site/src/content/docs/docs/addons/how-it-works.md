---
title: How addons work
description: The sandbox, 9 permissions, spending limits, branching story state, and overlapping work in SDK 0.5.0.
---

> **Applies to:** `@thelazyinn/sdk` `0.5.0`

The Lazy Inn runs every addon—including the bundled ones—through the same isolated sandbox and typed RPC bridge. Understanding these rules saves hours of debugging.

## Sandbox and runtime boundaries

- **Isolated worker:** Your `main.js` runs in a closed-off sandboxed worker/iframe with no access to the app’s DOM, `localStorage`, database, Node APIs, or native bridges.
- **Browser-safe only:** Use standard Web APIs (`crypto`, `TextEncoder`, `URL`, etc.) and the `inn` object passed to `register(inn)`. Never import `node:*` modules.
- **No direct network:** Calling global `fetch()` or `WebSocket` inside an addon worker is blocked by the sandbox CSP. To reach an external server, declare `"network"` in `permissions`, list exact hostnames in `hosts` (or declare a `kind: "server"` setting for user-entered addresses), and call `inn.net.fetch(...)`.
- **No wildcard shared hosts:** Wildcard host patterns like `*.vercel.app`, `*.workers.dev`, `*.github.io`, or `*.amazonaws.com` are rejected at install time because anyone can register a subdomain there. Use exact hostnames (e.g. `my-tool.workers.dev`) or your own domain (`*.example.com`).
- **Secrets stay in the vault:** Addons can declare `kind: "secret"` settings (bound to a specific `host`) or store secrets with `inn.secrets.set(name, value, host)`. The addon can check `inn.secrets.has(name)`, and pass `secretHeaders: { Authorization: "my_key" }` to `inn.net.fetch(...)`—the app injects the value only for that host and never hands the raw secret back to addon code.

## Permissions and approval

Declare only what you actually use in `manifest.json`:

| Permission | Enables |
| :--- | :--- |
| `story.read` | Reading `story.messages`, `chat.page`, `chat.message`, `chat.versions`, `chat.composer.get`, `PartInfo.message` |
| `story.write` | Editing/adding/deleting/restoring messages, cast changes, story options, story notes |
| `chat.control` | Sending messages, triggering/stopping/regenerating replies, undo, composer edits, scrolling, opening the drawer |
| `chat.look` | `inn.draw.*` rules (`part`, `look`, `marks`, `takeover`) and `chatCss` |
| `prompt` | `inn.prompt.inject`, `inn.change.message`, `inn.change.reply` and `inn.change.speaker`, `inn.preset.*`, `chat.memory.*`, `chat.lastPrompt` |
| `ai` | `inn.ai.ask`, `decide`, `picture`, `readAloud` and `countTokens` |
| `library.read` | Reading characters, personas, presets, and lorebooks |
| `library.write` | Saving or deleting presets and lorebooks |
| `network` | `inn.net.fetch` to declared `hosts` or a user-configured `server` setting |

Everything is checked against the user’s **approved snapshot**, not just the manifest file. If a newer version of your addon requests extra permissions, new hosts, new frames, or a changed tool description, the app pauses it until the user approves the update.

## Built-in limits

To prevent runaway loops or surprise API bills, each addon runs under enforced defaults:

- **Startup:** `register(inn)` must finish within **10 seconds**.
- **AI calls:** `10` calls per turn, `60` calls per hour, `300,000` tokens per hour. A picture counts as 30,000 tokens (about ten an hour), and reading aloud as 5 for each letter.
- **Prompt injections:** `2,000` tokens budget per addon by default.
- **Tool timeout:** long-running tools reset their timer whenever they call `run.report(progress)`—report progress during slow work, or return a `later` promise for background completion.

When a limit is hit, the app throws an error with `code: "LIMIT"` (or `"TIMEOUT"`). Always check `error.code`, not `error instanceof InnSdkError`, because errors cross the sandbox boundary:

```ts
import type { InnSdkErrorCode } from "@thelazyinn/sdk";

function errorCode(error: unknown): InnSdkErrorCode | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: InnSdkErrorCode }).code
    : undefined;
}

try {
  await inn.ai.ask({ model: "helper", prompt: "Summarize the last scene." });
} catch (error) {
  if (errorCode(error) === "LIMIT") {
    inn.ui.toast("Hourly AI call limit reached for this addon.");
  } else {
    throw error;
  }
}
```

## Three kinds of state

Choose the right storage layer for your data:

| Store | API | Behavior |
| :--- | :--- | :--- |
| **Story state** | `story.state.get()` / `.set()` / `.clear()` | Tied to the current point in the story tree. **Undo, swipes, and branches automatically roll it back.** |
| **Synced key-value** | `inn.state.kv` | Global to the addon across stories and **included in backups**. |
| **Local key-value** | `inn.state.local` | Global to the addon on this device only (**not** included in backups). |

### Upgrading story state (`stateVersion`)

If you change the shape of your `story.state` across versions:

1. Bump `stateVersion` in `manifest.json` (defaults to `1`, integer `1`–`10000`).
2. Register `inn.state.onUpgrade((value, oldVersion) => ...)` inside `register(inn)`.

The app runs your upgrade function lazily when opening older stories. If you bump `stateVersion` without registering `onUpgrade`, reading older state fails with `STATE_TOO_OLD`.

```ts
import { defineAddon, type JsonObject } from "@thelazyinn/sdk";

type TrackerV2 = { hp: number; maxHp: number; notes: string[] };

export default defineAddon({
  register(inn) {
    // Runs whenever a story saved under stateVersion 1 is opened under stateVersion 2.
    inn.state.onUpgrade((value, oldVersion) => {
      if (oldVersion < 2 && typeof value === "object" && value !== null && !Array.isArray(value)) {
        const old = value as JsonObject;
        return {
          hp: typeof old.hp === "number" ? old.hp : 10,
          maxHp: 10,
          notes: [],
        } satisfies TrackerV2;
      }
      return value;
    });

    // Global synced vs device-only key-value stores:
    void inn.state.kv.set("lastPreset", "fantasy"); // Included in backups
    void inn.state.local.set("dismissedTip", true); // Stays on this device only
  },
});
```

## Overlapping work and concurrency

Story state can only be mutated inside handlers that own a write slot (such as `tool.execute`, `command.execute`, `change.afterReply`, `onAction`, or `inn.story.run`).

- Use `inn.story.run(async (story) => { ... })` when reacting to an event (`inn.on(...)`) or a frame message (`inn.frames.onMessage(...)`) outside a turn. It rejects with `BUSY` while a reply is streaming.
- If a button press (`onAction`) races with another mutation from your own addon on the same story, the conflicting write fails with `CONFLICT` and saves nothing—re-read and handle cleanly.
- Every event handler receives `{ ...payload, by }`, where `by` is `{ kind: "user" | "ai" | "app" }` or `{ kind: "addon", addonId }`. Always check `event.by` to avoid triggering infinite loops off your own writes.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.on("message.added", async (event) => {
      // Ignore messages added by this addon so we never loop on ourselves.
      if (event.by.kind === "addon" && event.by.addonId === inn.addonId) return;

      try {
        await inn.story.run((story) => {
          const count = story.state.get<number>() ?? 0;
          story.state.set(count + 1);
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== "BUSY") throw error;
      }
    });
  },
});
```

## Sharing data between addons

Addons can collaborate cleanly without exposing private internals:

- Declare dependencies in `manifest.json` under `requires: [{ id, version, optional? }]`.
- Publish readable values with `inn.shared.set(name, value, story?)` (pass `story` to make the shared value follow undo and swipes) and read them with `inn.shared.get(addonId, name, story?)`.
- Opt in to cross-addon writes with `inn.shared.allowChanges(name, handler)` (callers use `inn.shared.change(...)`) or expose RPC actions with `inn.shared.offer(name, handler)` (callers use `inn.shared.call(...)`).

See full provider + consumer code in [Examples: Cross-addon collaboration](/docs/addons/examples#cross-addon-collaboration-shared--requires).
