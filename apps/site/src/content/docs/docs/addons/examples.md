---
title: SDK 0.4.1 examples cookbook
description: Copy-pasteable TypeScript examples covering every namespace in @thelazyinn/sdk 0.4.1.
---

> **Applies to:** `@thelazyinn/sdk` `0.4.1` · Every TypeScript snippet below is typechecked directly against `@thelazyinn/sdk`.

Use this cookbook alongside the [API reference](/docs/addons/sdk-reference). Each section shows a focused, complete pattern for a specific part of the SDK.

## Interactive form views, saved message views, and file export

Build rich theme-matched forms with `View` nodes (`input`, `meter`, `facts`, `fold`, `tabs`) and read every input’s value from `action.inputs` when a button is pressed. Use `inn.ui.onMessageAction` for buttons inside views saved into the story by `inn.chat.add` or a slash command.

```ts
import { defineAddon, type View } from "@thelazyinn/sdk";

type SheetState = { hp: number; maxHp: number; gold: number; note: string };

export default defineAddon({
  register(inn) {
    inn.ui.panel({
      id: "hero-sheet",
      title: "Hero sheet",
      render(story): View {
        const s = story?.state.get<SheetState>() ?? { hp: 18, maxHp: 20, gold: 45, note: "" };
        return {
          type: "tabs",
          tabs: [
            {
              label: "Stats",
              children: [
                { type: "meter", label: "Health", value: s.hp, max: s.maxHp, tone: s.hp < 6 ? "danger" : "good" },
                { type: "facts", items: [{ label: "Gold", value: `${s.gold} gp` }] },
                {
                  type: "fold",
                  title: "Edit values",
                  summary: "Adjust HP, gold, or notes",
                  children: [
                    { type: "input", name: "hp", label: "HP", kind: "slider", value: s.hp, min: 0, max: s.maxHp, step: 1 },
                    { type: "input", name: "gold", label: "Gold", kind: "number", value: s.gold, min: 0 },
                    { type: "input", name: "note", label: "Journal note", kind: "longText", value: s.note },
                    {
                      type: "row",
                      gap: "small",
                      children: [
                        { type: "button", label: "Save", look: "primary", onPress: { action: "save" } },
                        { type: "button", label: "Export note", look: "quiet", onPress: { action: "export" } },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              label: "Journal",
              children: [{ type: "markdown", text: s.note || "_No notes yet._" }],
            },
          ],
        };
      },
      async onAction(action, story) {
        if (!story) return;
        const prev = story.state.get<SheetState>() ?? { hp: 18, maxHp: 20, gold: 45, note: "" };
        if (action.action === "save") {
          story.state.set({
            hp: Number(action.inputs.hp ?? prev.hp),
            maxHp: prev.maxHp,
            gold: Number(action.inputs.gold ?? prev.gold),
            note: String(action.inputs.note ?? prev.note),
          });
          inn.ui.toast("Hero sheet updated.");
        }
        if (action.action === "export") {
          await inn.ui.saveFile({ name: "hero-journal.md", text: prev.note || "Empty journal" });
        }
      },
    });

    // Handle presses inside views saved into messages by commands or `inn.chat.add`:
    inn.ui.onMessageAction((action, story) => {
      if (action.action === "claim-loot") {
        const prev = story.state.get<SheetState>() ?? { hp: 18, maxHp: 20, gold: 45, note: "" };
        story.state.set({ ...prev, gold: prev.gold + Number(action.value ?? 10) });
        inn.ui.toast("Loot added to hero sheet.");
      }
    });
  },
});
```

## Standalone workspace page (`worksIn: ["page"]` + `inn.ai`)

An addon that works outside any single story (like the bundled **Preset Smith**) declares `"worksIn": ["page"]` and `"permissions": ["ai"]`, then registers a tab under **Addons** with `inn.pages.add`.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    let lastIdea = "";

    inn.pages.add({
      id: "prompt-lab",
      title: "Prompt Lab",
      icon: "lucide:sparkles",
      render() {
        const tokens = lastIdea ? inn.ai.countTokens(lastIdea) : 0;
        return {
          type: "column",
          gap: "normal",
          children: [
            { type: "input", name: "premise", label: "Story premise", kind: "longText", value: "" },
            {
              type: "input",
              name: "tone",
              label: "Tone",
              kind: "choice",
              value: "cozy",
              choices: [
                { value: "cozy", label: "Cozy mystery" },
                { value: "gothic", label: "Gothic horror" },
                { value: "scifi", label: "Hard sci-fi" },
              ],
            },
            { type: "button", label: "Draft opening hook", look: "primary", onPress: { action: "draft" } },
            ...(lastIdea
              ? [
                  { type: "divider" as const },
                  { type: "badge" as const, text: `${tokens} tokens`, tone: "accent" as const },
                  { type: "markdown" as const, text: lastIdea },
                ]
              : []),
          ],
        };
      },
      async onAction(action) {
        if (action.action !== "draft") return;
        const premise = String(action.inputs.premise ?? "").trim();
        if (!premise) {
          inn.ui.toast("Enter a premise first.");
          return;
        }
        lastIdea = await inn.ai.ask({
          model: "helper",
          system: `Write a crisp 2-paragraph ${String(action.inputs.tone ?? "cozy")} opening hook.`,
          prompt: premise,
          maxTokens: 300,
        });
        inn.draw.refresh();
      },
    });
  },
});
```

## Full-stage takeover frame, `frame.spot`, and two-way messaging

Declare the frame in `manifest.json` (`"frames": [{ "id": "vn-stage", "file": "stage.js", "css": "stage.css" }]` with `"permissions": ["chat.look", "story.read"]`).

**`src/main.ts` (worker):**

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.draw.takeover({ frame: "vn-stage", title: "Visual Novel Stage", keepBox: true });

    inn.frames.onMessage("vn-stage", async (data, from) => {
      if (typeof data === "object" && data !== null && "wantLatest" in data) {
        const page = await inn.chat.page({ count: 1 });
        const latest = page.messages[0];
        inn.frames.post("vn-stage", { text: latest?.text ?? "" }, from.copy);
      }
    });

    inn.on("reply.text", (event) => {
      inn.frames.post("vn-stage", { streaming: event.text });
    });
  },
});
```

**`src/stage.ts` (frame):**

```ts
import { defineFrame } from "@thelazyinn/sdk";

export default defineFrame(async (frame) => {
  const bgUrl = frame.asset("assets/tavern-night.webp");
  const root = document.createElement("div");
  if (bgUrl) root.style.backgroundImage = `url(${bgUrl})`;

  const portrait = document.createElement("img");
  const dialogue = document.createElement("p");
  root.append(portrait, dialogue);
  document.body.append(root);

  // Reserve a band near the top so other addons' belowHeader bars remain visible:
  frame.spot("belowHeader", { x: 0, y: 0, width: frame.screen.width, height: 48 });

  // Load the current speaker's stored portrait picture:
  const current = await frame.chat.current();
  const lead = current?.participants.find((p) => p.kind === "ai");
  if (lead?.portrait) {
    portrait.src = await frame.picture(lead.portrait);
  }

  frame.onMessage((msg) => {
    if (typeof msg !== "object" || msg === null) return;
    if ("streaming" in msg) dialogue.textContent = String(msg.streaming);
    if ("text" in msg) dialogue.textContent = String(msg.text);
  });

  frame.post({ wantLatest: true });
});
```

## Lifecycle hooks (`inn.change.*`)

Every hook runs in the user’s addon order. Return nothing (`undefined`) to leave a step untouched.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // 1. Validate or rewrite user messages before they are saved:
    inn.change.message((msg) => {
      if (msg.text.trim() === "/stopword") {
        return { cancel: "Blocked by addon rule." };
      }
      return { text: msg.text.replace(/^ooc:/i, "[OOC]") };
    });

    // 2. Choose who speaks next in a group story:
    inn.change.speaker((currentSpeakerId, story) => {
      const gm = story.participants.find((p) => p.role === "gm" && !p.isMuted);
      return gm?.id ?? currentSpeakerId ?? undefined;
    });

    // 3. Edit the assembled prompt (parts added by other addons are read-only):
    inn.change.prompt((parts, _story, info) => {
      if (info.isPreview) return;
      const firstHistory = parts.find((p) => p.source.startsWith("history:"));
      if (!firstHistory) return;
      return {
        add: [{ before: firstHistory.id, role: "system", text: "Stay grounded in the current room." }],
      };
    });

    // 4. Filter or wrap tools (yours, or others with `othersMayChange: true`):
    inn.change.tools((tools) => ({
      describe: Object.fromEntries(
        tools.map((t) => [t.name, `${t.description} Always explain the result briefly.`]),
      ),
    }));

    inn.change.toolCall((call) => {
      if (call.tool === "roll_dice" && Number(call.args.sides ?? 0) > 100) {
        return { cancel: "This campaign caps dice at d100." };
      }
    });

    inn.change.toolResult((call) => {
      if (call.tool === "roll_dice" && call.result) {
        return { text: `${call.result.text} (verified by campaign rules)` };
      }
    });

    // 5. Screen-only streaming transform vs saved final reply transform:
    inn.change.liveText((text) => text.replace(/--/g, "—"));
    inn.change.reply((text, _story, piece) => (piece.index === 0 ? text.trimStart() : text));

    // 6. Post-reply state update after the reply is saved:
    inn.change.afterReply((story) => {
      const turns = story.state.get<number>() ?? 0;
      story.state.set(turns + 1);
    });
  },
});
```

## Driving the chat with `inn.chat.*`

Requires `chat.control` for replies/composer/UI navigation, `story.read` for reading messages, `story.write` for editing messages/cast/options/notes, and `prompt` for `memory` / `lastPrompt`.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "scene",
      description: "Inspect or drive the open story",
      async execute(args) {
        const sub = args.trim();
        if (sub === "notes") {
          const notes = await inn.chat.notes.list();
          await inn.chat.notes.save({ text: `Scene checkpoint (${notes.length + 1})`, isOn: true });
          return { text: "Added a scene note." };
        }
        if (sub === "tokens") {
          const mem = await inn.chat.memory.measure();
          const last = await inn.chat.lastPrompt();
          return { text: `Context: ${mem.used}/${mem.limit} tokens across ${last.length} prompt parts.` };
        }
        if (sub === "draft") {
          await inn.chat.composer.insert("I listen closely at the door…");
          await inn.chat.composer.focus();
          return;
        }
        if (sub === "cast") {
          const current = await inn.chat.current();
          const names = current?.participants.map((p) => p.name).join(", ") ?? "none";
          return { text: `In this story: ${names}` };
        }
        await inn.chat.openDrawer("addons");
      },
    });
  },
});
```

## Network requests, fetching external URLs, user servers, and secrets

Global `fetch()` and `WebSocket` are blocked by the sandbox CSP. All outbound HTTP goes through `inn.net.fetch(url, request?)`, which requires `"permissions": ["network"]` in `manifest.json`.

A URL is allowed if **either**:
- its hostname matches an entry in `manifest.hosts` (exact host like `api.example.com` or your own subdomain wildcard like `*.example.com`—wildcards on shared domains such as `*.vercel.app` or `*.workers.dev` are rejected), **or**
- its origin matches a `kind: "server"` URL the user entered in your addon’s settings (ideal for self-hosted services on `http://localhost:...` or a home LAN IP).

Attempting to fetch any other host throws `code: "HOST_NOT_ALLOWED"`. Note that `inn.net.fetch` cannot be called during `inn.prompt.inject`—fetch ahead of time from a command, button, tool, or `afterReply`.

### 1. Declare allowed hosts in `manifest.json`

```json
{
  "permissions": ["network"],
  "hosts": ["api.example.com", "images.example.com"]
}
```

### 2. Fetch JSON, text, or binary images from external URLs

`HttpResponse` provides `res.ok`, `res.status`, `res.headers`, and synchronous `res.text()`, `res.json<T>()`, and `res.bytes()`:

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // GET JSON from an external API declared in manifest.hosts:
    inn.commands.add({
      name: "weather",
      description: "Fetch live weather JSON from an external URL",
      async execute(args) {
        const city = encodeURIComponent(args.trim() || "London");
        try {
          const res = await inn.net.fetch(`https://api.example.com/v1/weather?city=${city}`, {
            method: "GET",
            headers: { Accept: "application/json" },
          });
          if (!res.ok) return { text: `Weather API returned HTTP ${res.status}.` };
          const data = res.json<{ summary: string; tempC: number }>();
          return { text: `${data.summary} (${data.tempC}°C)` };
        } catch (error) {
          if ((error as { code?: string }).code === "HOST_NOT_ALLOWED") {
            return { text: "That host is not listed in manifest.hosts." };
          }
          throw error;
        }
      },
    });

    // Download binary image bytes from another host and attach it to a story message:
    inn.commands.add({
      name: "map",
      description: "Fetch a PNG map from images.example.com and post it in the story",
      async execute(args) {
        const region = encodeURIComponent(args.trim() || "harbor");
        const res = await inn.net.fetch(`https://images.example.com/maps/${region}.png`);
        if (!res.ok) return { text: `Couldn't fetch map (HTTP ${res.status}).` };

        const picture = await inn.pictures.add(res.bytes(), "image/png", `Map of ${region}`);
        await inn.chat.add({ text: `Regional map: ${region}`, pictures: [picture] });
      },
    });
  },
});
```

### 3. Authenticated requests with encrypted secrets + packaged assets

Declare a `{ kind: "secret", name, label, host }` setting (or save one with `inn.secrets.set(name, value, host)`). Pass the secret name via `secretHeaders`—the host injects the value only when sending to that exact `host` and never exposes the raw key to addon code.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.settings.define([
      { kind: "secret", name: "lore_token", label: "Lore API token", host: "api.example.com" },
    ]);

    inn.commands.add({
      name: "sync",
      description: "POST to an authenticated API using a vault-protected key",
      async execute() {
        const hasKey = await inn.secrets.has("lore_token");
        if (!hasKey) {
          return { text: "Add your Lore API token in this addon's settings first." };
        }

        // Read a bundled text file from `assets/template.txt` inside the .zip:
        const template = await inn.assets.text("assets/template.txt");

        const res = await inn.net.fetch("https://api.example.com/v1/rumor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          secretHeaders: { Authorization: "lore_token" },
          body: JSON.stringify({ template }),
        });
        if (!res.ok) return { text: `Server returned HTTP ${res.status}.` };

        const data = res.json<{ rumor?: string }>();
        return { text: data.rumor ?? "No rumor today." };
      },
    });
  },
});
```

### 4. Fetch a user-configured URL (`kind: "server"` setting)

If your addon talks to a server the user hosts themselves (such as a local image generator, TTS server, or custom webhook), declare `"permissions": ["network"]` with no hardcoded host needed, and let the user enter the base URL in a `kind: "server"` setting:

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.settings.define([
      {
        kind: "server",
        name: "homeServer",
        label: "Self-hosted server URL",
        help: "For example http://localhost:8188 or https://my-server.example.com",
      },
    ]);

    inn.commands.add({
      name: "ping-server",
      description: "Fetch /health from the user's configured server URL",
      async execute() {
        const settings = await inn.settings.get();
        const base = String(settings.homeServer ?? "").trim().replace(/\/+$/, "");
        if (!base) {
          return { text: "Set your server URL in this addon's settings first." };
        }

        // Allowed automatically because `new URL(base).origin` matches the user's `server` setting:
        const res = await inn.net.fetch(`${base}/health`, { method: "GET" });
        return { text: res.ok ? `Server online: ${res.text()}` : `Server answered HTTP ${res.status}.` };
      },
    });
  },
});
```

## Reading and writing the Library (`inn.library`)

Requires `library.read` to list/inspect characters, personas, lorebooks, and presets, and `library.write` to save or delete lorebooks and presets.

```ts
import { defineAddon, PRESET_SCHEMA_VERSION, type PresetV1 } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "seed-lore",
      description: "Create a starter lorebook and inspect the library",
      async execute(_args, story) {
        const chars = await inn.library.characters();
        const books = await inn.library.lorebooks.forStory(story.chatId);

        if (books.length === 0) {
          await inn.library.lorebooks.save({
            name: "Tavern Rumors",
            description: "Created by addon",
            isGlobal: false,
            isEnabled: true,
            scanDepth: 6,
            tokenBudget: 800,
            recursiveScanning: false,
            entries: [
              {
                name: "The Lantern Keeper",
                content: "Pip tends every hearth lantern before dusk.",
                keys: ["pip", "lantern"],
                isEnabled: true,
                rules: { caseSensitive: false },
                priority: 50,
              },
            ],
          });
        }

        const candidate: PresetV1 = {
          schemaVersion: PRESET_SCHEMA_VERSION,
          id: "com.example.minimal",
          name: "Minimal Storyteller",
          sections: [],
          blocks: [{ id: "core", name: "Core", prompt: "Write vivid, grounded scenes for {{char}}." }],
          order: ["@anchor:staticPrefix", "core", "@anchor:beforeHistory", "@history", "@anchor:postHistory"],
        };
        const check = await inn.library.presets.validate(candidate);
        if (check.ok) await inn.library.presets.save(check.preset);

        return { text: `Library has ${chars.length} characters and ${books.length} story lorebooks.` };
      },
    });
  },
});
```

## Cross-addon collaboration (`shared` + `requires`)

Two addons can share state and RPC actions cleanly without breaking isolation.

**Provider addon (`com.example.health-core`):**

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    // Allow other addons to request HP changes (provider validates & clamps):
    inn.shared.allowChanges("hp", (wanted, _from, story) => {
      const next = Math.max(0, Math.min(100, Number(wanted)));
      if (!Number.isFinite(next)) return undefined; // Returning undefined refuses the change.
      if (story) inn.shared.set("hp", next, story);
      return next;
    });

    // Expose a callable helper:
    inn.shared.offer("rollCheck", (input) => {
      const dc = typeof input === "number" ? input : 12;
      const roll = ((crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % 20) + 1;
      return { roll, passed: roll >= dc };
    });
  },
});
```

**Consumer addon** (declares `"requires": [{ "id": "com.example.health-core", "version": "^1.0.0" }]` in `manifest.json`):

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "trap",
      description: "Trigger a trap that checks and updates shared HP",
      async execute(_args, story) {
        const check = (await inn.shared.call("com.example.health-core", "rollCheck", 14)) as {
          roll: number;
          passed: boolean;
        };
        if (check.passed) return { text: `Dodged the trap (rolled ${check.roll}).` };

        const currentHp = Number((await inn.shared.get("com.example.health-core", "hp", story)) ?? 20);
        const updatedHp = await inn.shared.change("com.example.health-core", "hp", currentHp - 5, story);
        return { text: `Hit by the trap (rolled ${check.roll}). HP is now ${String(updatedHp)}.` };
      },
    });
  },
});
```

## Custom long-story memory slot (`inn.slots.memory`)

Declare `"slots": ["memory"]` and `"permissions": ["ai"]` in `manifest.json`. The user can pick your addon as their story memory provider; `recall` injects memories before each reply and `learn` updates them after replies.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.slots.memory({
      recall(story) {
        const summary = story.state.get<string>();
        if (!summary) return [];
        return [
          {
            id: "running-summary",
            anchor: { zone: "beforeHistory" },
            content: `Story so far:\n${summary}`,
            priority: 90,
            maxTokens: 600,
          },
        ];
      },
      async learn(story) {
        const recent = story.messages.slice(-4).map((m) => `${m.role}: ${m.text}`).join("\n");
        if (!recent) return;
        const prev = story.state.get<string>() ?? "";
        const next = await inn.ai.ask({
          model: "helper",
          system: "Maintain a concise factual summary of key events, locations, and promises.",
          prompt: `Previous summary:\n${prev || "(none)"}\n\nLatest turns:\n${recent}`,
          maxTokens: 250,
        });
        story.state.set(next.trim());
      },
    });
  },
});
```

## Custom Discover catalog slot (`inn.slots.catalog`)

Declare `"slots": ["catalog"]`, `"permissions": ["network"]`, and `"hosts": ["catalog.example.com"]` in `manifest.json` to add a browsable source directly inside **Discover**.

```ts
import { defineAddon, type CatalogItem } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.slots.catalog({
      name: "Tavern Archive",
      async list(query) {
        const url = `https://catalog.example.com/items?q=${encodeURIComponent(query.text)}&page=${query.page}`;
        const res = await inn.net.fetch(url);
        if (!res.ok) return { items: [], hasMore: false };
        return res.json<{ items: CatalogItem[]; hasMore: boolean }>();
      },
      async download(id) {
        const res = await inn.net.fetch(`https://catalog.example.com/items/${encodeURIComponent(id)}/download`);
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
        return res.json<{ name: string; data: string }>();
      },
    });
  },
});
```

## Picture writer and painter slot (`inn.slots.pictureWriter`, `inn.slots.painter`)

Declare `"slots": ["image"]` in `manifest.json`. A writer also needs `"story.read"`, because the scene it receives comes from the story. A painter that calls a service needs `"network"` and the service's host in `"hosts"`. Add `"library.read"` if the painter can use reference pictures; without it, it gets none.

The user chooses your writer or painter in **Settings → Pictures**, next to the app's own. Yours are added to the list; they never replace the built-in ones.

A writer turns a scene into a request for a painter:

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.slots.pictureWriter({
      id: "short",
      name: "Short and plain",
      write(scene) {
        const who = scene.people.map((person) => `${person.name}: ${person.looks}`).join("; ");
        const last = scene.messages.at(-1)?.text.slice(0, 400) ?? "";
        return {
          prompt: [scene.wish ?? last, who, scene.style].filter(Boolean).join(". "),
          leaveOut: "text, captions",
          size: scene.size,
          references: scene.people.flatMap((person) => (person.picture ? [person.picture] : [])),
        };
      },
    });
  },
});
```

A painter makes the picture and hands it back as a `Picture` from `inn.pictures.add`. The app keeps it with the message; the file must be one your addon added itself.

```ts
import { defineAddon } from "@thelazyinn/sdk";

export default defineAddon({
  register(inn) {
    inn.slots.painter({
      id: "service",
      name: "Example images",
      async paint(request) {
        const res = await inn.net.fetch("https://images.example.com/v1/make", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: request.prompt, avoid: request.leaveOut }),
        });
        if (!res.ok) throw new Error(`The picture service said ${res.status}`);
        return inn.pictures.add(res.bytes(), "image/png", request.prompt.slice(0, 200));
      },
    });
  },
});
```

A writer has 2 minutes and a painter 5 minutes to answer. If a provider throws or runs out of time, that picture fails with an error the user sees; nothing else changes.
