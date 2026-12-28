import { type AddonDefinition, defineAddon, type Inn } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { USED_FILE_HASHES } from "../src/db/store.js";
import type { Engine, StoredMessage } from "../src/index.js";
import { connected, ended, PNG, say, setup, tale, words } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

const PERMISSIONS = ["story.read", "chat.control", "story.write", "chat.look", "prompt", "ai"];
const NO_ARGS = { type: "object", properties: {} } as const;
const tool = (name: string) => ({ name, label: name, description: name });
const text = (value: string) => ({ type: "text" as const, text: value });

type Register = (inn: Inn) => void;
type More = Record<string, unknown>;

async function withAddons(...addons: [Register, More?][]) {
  return withAddonsOptions({}, ...addons);
}

async function withAddonsOptions(
  engineOptions: { addonInjectTimeoutMs?: number },
  ...addons: [Register, More?][]
) {
  const sandbox = testSandbox();
  const s = await connected(undefined, { sandbox, ...engineOptions });
  for (const [register, more] of addons) {
    const definition: AddonDefinition = defineAddon({ register });
    const manifest = {
      id: "test.addon",
      name: "Test addon",
      version: "1.0.0",
      sdkVersion: "^0.3.0",
      worksIn: ["story"],
      permissions: PERMISSIONS,
      ...more,
    };
    const file = new Blob([
      zipSync({
        "manifest.json": strToU8(JSON.stringify(manifest)),
        "main.js": strToU8(sandbox.add(definition)),
      }) as Uint8Array<ArrayBuffer>,
    ]);
    const seen = await s.engine.request("addons.inspect", { file });
    await s.engine.request("addons.install", { id: seen.id });
  }
  const { engine } = s;
  const chatId = await tale(engine, "Mara");
  await engine.request("chats.show", { id: chatId });
  const command = (name: string, args = "") =>
    engine.request("addons.command", { addonId: "test.addon", name, args, chatId });
  const messages = async () => (await engine.request("chats.open", { id: chatId })).messages;
  const last = async () => (await messages()).at(-1) as StoredMessage;
  const calls = async () =>
    (await messages()).flatMap((m) =>
      m.parts.flatMap((p) => (p.type === "tool_call" ? [`${p.status}: ${p.result?.text}`] : [])),
    );
  const windows = () => engine.request("addons.windows", undefined);
  return { ...s, sandbox, chatId, command, last, calls, windows };
}

/** Something a test finishes by hand. */
function byHand<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const paintTool = { tools: [tool("paint")] };
const paints =
  (later: () => Promise<{ text: string }>): Register =>
  (inn) =>
    inn.tools.add({
      name: "paint",
      parameters: NO_ARGS,
      execute: () => ({ text: "Painting", later: later() }),
    });

describe("work that goes on after the reply", () => {
  it("is done when it finishes while the reply is still being written", async () => {
    const painting = byHand<{ text: string }>();
    const { engine, ai, chatId, calls, events } = await withAddons([
      paints(() => painting.promise),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["While ", "we wait."], hold: true });
    const done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "Paint it" });
    await expect.poll(() => ai.requests.length).toBe(2);
    painting.resolve({ text: "Painted" });
    await expect
      .poll(() =>
        events.some((e) => e.name === "reply" && JSON.stringify(e.data).includes("Painted")),
      )
      .toBe(true);
    ai.letGo();
    await done;
    expect(await calls()).toEqual(["done: Painted"]);
  });

  it("is done when it was finished from the start", async () => {
    const { engine, ai, chatId, calls } = await withAddons([
      paints(() => Promise.resolve({ text: "Painted" })),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    await expect.poll(calls).toEqual(["done: Painted"]);
  });

  it("is kept apart between two addons", async () => {
    const first = byHand<{ text: string }>();
    const second = byHand<{ text: string }>();
    const slow =
      (name: string, later: Promise<{ text: string }>): Register =>
      (inn) =>
        inn.tools.add({ name, parameters: NO_ARGS, execute: () => ({ text: "Wait", later }) });
    const { engine, ai, chatId, calls } = await withAddons(
      [slow("one", first.promise), { id: "a.one", tools: [tool("one")] }],
      [slow("two", second.promise), { id: "b.two", tools: [tool("two")] }],
    );
    ai.next(
      { tool: { name: "one", args: {} } },
      { tool: { name: "two", args: {} } },
      { text: ["Ok."] },
    );
    await say(engine, chatId, "Both");
    second.resolve({ text: "Second" });
    first.resolve({ text: "First" });
    await expect.poll(calls).toEqual(["done: First", "done: Second"]);
  });

  it("fails when the addon is turned off", async () => {
    const { engine, ai, chatId, calls } = await withAddons([
      paints(() => new Promise(() => {})),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    await engine.request("addons.setEnabled", { id: "test.addon", isEnabled: false });
    await expect.poll(calls).toEqual(["failed: The addon was turned off"]);
  });

  it("is kept when Continue writes to the same message", async () => {
    const painting = byHand<{ text: string }>();
    const { engine, ai, chatId, calls, last } = await withAddons([
      paints(() => painting.promise),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    ai.next({ text: ["More."] });
    const more = ended(engine, chatId);
    await engine.request("turn.continue", { chatId, messageId: (await last()).id });
    await more;
    expect(await calls()).toEqual(["running: Painting"]);
    painting.resolve({ text: "Painted" });
    await expect.poll(calls).toEqual(["done: Painted"]);
  });

  it("is kept when it finishes while Continue writes to the same message", async () => {
    const painting = byHand<{ text: string }>();
    const { engine, ai, chatId, calls, last, events } = await withAddons([
      paints(() => painting.promise),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    const asked = ai.requests.length;
    ai.next({ text: ["More ", "words."], hold: true });
    const more = ended(engine, chatId);
    await engine.request("turn.continue", { chatId, messageId: (await last()).id });
    await expect.poll(() => ai.requests.length).toBe(asked + 1);
    await expect.poll(async () => (await last()).status).toBe("streaming");
    painting.resolve({ text: "Painted" });
    await expect
      .poll(() =>
        events.some((e) => e.name === "reply" && JSON.stringify(e.data).includes("Painted")),
      )
      .toBe(true);
    ai.letGo();
    await more;
    expect(await calls()).toEqual(["done: Painted"]);
    expect(words(await last())).toContain("More words.");
  });

  it("can use the app while the same addon adds to the prompt", async () => {
    const asked = byHand<string>();
    const adding = byHand<void>();
    const { engine, ai, chatId, calls } = await withAddons([
      (inn) => {
        let isPainting = false;
        paints(async () => {
          isPainting = true;
          await adding.promise;
          const answer = await inn.ai.ask({ prompt: "Describe it" }).then(
            () => "answered",
            (error) => error.code,
          );
          asked.resolve(answer);
          return { text: "Painted" };
        })(inn);
        inn.prompt.inject(async () => {
          if (!isPainting) return [];
          adding.resolve();
          await asked.promise;
          return [];
        });
      },
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    ai.next({ text: ["A crow."] }, { text: ["Hi."] });
    await say(engine, chatId, "And now?");
    expect(await asked.promise).toBe("answered");
    await expect.poll(calls).toEqual(["done: Painted"]);
  });

  it("isn't left running in a message an addon deleted", async () => {
    const { engine, ai, chatId, calls, command, last } = await withAddons([
      (inn) => {
        paints(() => new Promise(() => {}))(inn);
        inn.commands.add({
          name: "remove",
          description: "Deletes a message",
          execute: (args) => inn.chat.delete(args),
        });
      },
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    const { id: messageId } = await last();
    await command("remove", messageId);
    await engine.request("messages.restore", { chatId, messageId });
    expect(await calls()).toEqual(["failed: Stopped"]);
  });

  it("is told to stop by Stop", async () => {
    let signal: AbortSignal | undefined;
    const { engine, ai, chatId, calls } = await withAddons([
      (inn) =>
        inn.tools.add({
          name: "paint",
          parameters: NO_ARGS,
          execute: (_args, story) => {
            signal = story.signal;
            return { text: "Painting", later: new Promise(() => {}) };
          },
        }),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    expect(signal?.aborted).toBe(false);
    await engine.request("turn.stop", { chatId });
    await expect.poll(() => signal?.aborted).toBe(true);
    await expect.poll(calls).toEqual(["failed: Stopped"]);
  });

  it("also finishes in the original of a reply an addon changed", async () => {
    const painting = byHand<{ text: string }>();
    const { engine, ai, chatId, calls, last } = await withAddons([
      (inn) => {
        paints(() => painting.promise)(inn);
        inn.change.reply((reply) => `${reply} (checked)`);
      },
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    painting.resolve({ text: "Painted" });
    await expect.poll(calls).toEqual(["done: Painted"]);
    await engine.request("messages.restore", { chatId, messageId: (await last()).id });
    expect(words(await last())).not.toContain("checked");
    expect(await calls()).toEqual(["done: Painted"]);
  });
});

describe("presses", () => {
  it("count each when they come fast", async () => {
    const { command, last } = await withAddons([
      (inn) => {
        inn.commands.add({
          name: "up",
          description: "Adds one",
          execute: async (_args, story) => {
            const count = story.state.get<number>() ?? 0;
            await inn.state.kv.get("anything");
            story.state.set(count + 1);
          },
        });
        inn.commands.add({
          name: "show",
          description: "Shows the count",
          execute: (_args, story) => ({ text: `Count ${story.state.get()}` }),
        });
      },
    ]);
    await Promise.all([command("up"), command("up"), command("up")]);
    await command("show");
    expect(words(await last())).toContain("Count 3");
  });

  it("can send a message that the same addon changes", async () => {
    const { engine, ai, chatId, command } = await withAddons([
      (inn) => {
        inn.change.message(({ text: message }) => ({ text: `${message}!` }));
        inn.commands.add({
          name: "go",
          description: "Says hello",
          execute: async (_args, story) => {
            await inn.chat.send({ text: "Hello" });
            story.state.set("sent");
          },
        });
        inn.commands.add({
          name: "show",
          description: "Shows the state",
          execute: (_args, story) => ({ text: `State ${story.state.get()}` }),
        });
      },
    ]);
    ai.next({ text: ["Hi."] });
    const done = ended(engine, chatId);
    await command("go");
    await done;
    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages.map(words)).toContain("Hello!");
    await command("show");
    expect(words((await engine.request("chats.open", { id: chatId })).messages.at(-1))).toContain(
      "State sent",
    );
  });

  it("don't overwrite what changed while they waited for the user", async () => {
    const { engine, command, last, windows } = await withAddons([
      (inn) => {
        inn.ui.panel({ id: "ask", title: "Ask", render: () => text("Sure?") });
        inn.commands.add({
          name: "ask",
          description: "Asks first",
          execute: async (_args, story) => {
            await inn.ui.open("ask");
            story.state.set("old");
          },
        });
        inn.commands.add({
          name: "set",
          description: "Sets it",
          execute: (_args, story) => story.state.set("new"),
        });
        inn.commands.add({
          name: "show",
          description: "Shows it",
          execute: (_args, story) => ({ text: `It is ${story.state.get()}` }),
        });
      },
    ]);
    const asking = command("ask").then(
      () => "saved",
      (error: Error) => error.message,
    );
    await expect.poll(async () => (await windows()).length).toBe(1);
    await command("set");
    await engine.request("addons.closeWindow", { addonId: "test.addon", id: "ask" });
    expect(await asking).toContain("The story moved on");
    await command("show");
    expect(words(await last())).toContain("It is new");
  });
});

/** Commands that show and change one counter. */
const counter = (inn: Inn) => {
  inn.commands.add({
    name: "up",
    description: "Adds one",
    execute: (_args, story) => story.state.set((story.state.get<number>() ?? 0) + 1),
  });
  inn.commands.add({
    name: "show",
    description: "Shows the count",
    execute: (_args, story) => ({ text: `Count ${JSON.stringify(story.state.get() ?? 0)}` }),
  });
};
const tried = (work: Promise<unknown>) =>
  work.then(
    () => "saved",
    (error: Error) => error.message,
  );

describe("presses that overlap", () => {
  it("don't lose the one that waited for the user", async () => {
    const started = byHand<void>();
    const goOn = byHand<void>();
    const { engine, command, last, windows } = await withAddons([
      (inn) => {
        counter(inn);
        inn.ui.panel({ id: "ask", title: "Ask", render: () => text("Sure?") });
        inn.commands.add({
          name: "ask",
          description: "Asks first",
          execute: async (_args, story) => {
            await inn.ui.open("ask");
            story.state.set((story.state.get<number>() ?? 0) + 1);
          },
        });
        inn.commands.add({
          name: "slow",
          description: "Adds one slowly",
          execute: async (_args, story) => {
            started.resolve();
            await goOn.promise;
            story.state.set((story.state.get<number>() ?? 0) + 1);
          },
        });
      },
    ]);
    const asking = tried(command("ask"));
    await expect.poll(async () => (await windows()).length).toBe(1);
    const slow = tried(command("slow"));
    await started.promise;
    await engine.request("addons.closeWindow", { addonId: "test.addon", id: "ask" });
    expect(await asking).toBe("saved");
    goOn.resolve();
    expect(await slow).toContain("The story moved on");
    await command("show");
    expect(words(await last())).toContain("Count 1");
  });

  it("say so when the reply they started changed the same data", async () => {
    const { engine, ai, chatId, command, last } = await withAddons([
      (inn) => {
        counter(inn);
        inn.change.message((_message, story) => {
          story.state.set("from the hook");
        });
        inn.commands.add({
          name: "go",
          description: "Says hello",
          execute: async (_args, story) => {
            await inn.chat.send({ text: "Hello" });
            story.state.set("from the press");
          },
        });
      },
    ]);
    ai.next({ text: ["Hi."] });
    const done = ended(engine, chatId);
    expect(await tried(command("go"))).toContain("had already changed this addon's data");
    await done;
    await command("show");
    expect(words(await last())).toContain("from the hook");
  });

  it("say so when they end after the reply they started", async () => {
    const goOn = byHand<void>();
    const { engine, ai, chatId, command, last } = await withAddons([
      (inn) => {
        counter(inn);
        inn.change.afterReply((story) => story.state.set("after the reply"));
        inn.commands.add({
          name: "go",
          description: "Says hello",
          execute: async (_args, story) => {
            await inn.chat.send({ text: "Hello" });
            await goOn.promise;
            story.state.set("from the press");
          },
        });
      },
    ]);
    ai.next({ text: ["Hi."] });
    const done = ended(engine, chatId);
    const going = tried(command("go"));
    await done;
    goOn.resolve();
    expect(await going).toContain("had already changed this addon's data");
    await command("show");
    expect(words(await last())).toContain("after the reply");
  });

  it("let another addon change a shared value in the reply they started", async () => {
    const { engine, ai, chatId, command, events, last } = await withAddons(
      [
        (inn) => {
          inn.shared.allowChanges("hp", (wanted) => wanted);
          inn.commands.add({
            name: "go",
            description: "Says hello",
            execute: async () => {
              await inn.chat.send({ text: "Hello" });
            },
          });
          inn.commands.add({
            name: "show",
            description: "Shows it",
            execute: async (_args, story) => ({
              text: `HP ${await inn.shared.get("test.addon", "hp", story)}`,
            }),
          });
        },
      ],
      [
        (inn) =>
          inn.change.message(async (_message, story) => {
            await inn.shared.change("test.addon", "hp", 7, story);
          }),
        { id: "b.two", requires: [{ id: "test.addon", version: "^1.0.0" }] },
      ],
    );
    ai.next({ text: ["Hi."] });
    const done = ended(engine, chatId);
    await command("go");
    await done;
    expect(events.filter((e) => e.name === "notice")).toEqual([]);
    await command("show");
    expect(words(await last())).toContain("HP 7");
  });
});

describe("limits", () => {
  it("still count for a reply while a window is open", async () => {
    const { engine, ai, chatId, command, windows } = await withAddonsOptions(
      { addonInjectTimeoutMs: 80 },
      [
        (inn) => {
          inn.ui.panel({ id: "map", title: "Map", render: () => text("Map") });
          inn.commands.add({
            name: "map",
            description: "Opens the map",
            execute: () => {
              void inn.ui.open("map", null, { as: "floating" });
            },
          });
          inn.prompt.inject(() => new Promise(() => {}));
        },
      ],
    );
    await command("map");
    await expect.poll(async () => (await windows()).length).toBe(1);
    ai.next({ text: ["Hi."] });
    expect((await say(engine, chatId, "Hello")).status).toBe("complete");
  }, 15_000);

  it("keep a slow helper inside inject away from the AI", async () => {
    const codes: string[] = [];
    const { engine, ai, chatId } = await withAddons([
      (inn) => {
        const helper = async () => {
          await Promise.resolve();
          return inn.ai.ask({ prompt: "Anything" });
        };
        inn.prompt.inject(async () => {
          codes.push(
            await helper().then(
              () => "answered",
              (error) => error.code,
            ),
          );
          return [];
        });
      },
    ]);
    ai.next({ text: ["Hi."] }, { text: ["Hi."] });
    await say(engine, chatId, "Hello");
    expect(codes).toEqual(["PERMISSION_DENIED"]);
  });

  it("make drawings wait instead of stopping the addon", async () => {
    const { engine, events, chatId, last } = await withAddons([
      (inn) => inn.draw.part("message.body", { how: "after", render: () => text("Drawn") }),
    ]);
    await say(engine, chatId, "Hello");
    const messageId = (await last()).id;
    const [addon] = (await engine.request("addons.list")).filter((a) => a.id === "test.addon");
    const partId = addon?.parts[0]?.id ?? "";
    const drawn = await Promise.all(
      Array.from({ length: 250 }, () =>
        engine.request("addons.part", { addonId: "test.addon", partId, chatId, messageId }),
      ),
    );
    expect(drawn.every((view) => view?.type === "text")).toBe(true);
    expect(events.filter((e) => e.name === "notice")).toEqual([]);
  }, 15_000);
});

describe("what a change leaves behind", () => {
  it("keeps the words Continue added when the original is put back", async () => {
    const { engine, ai, chatId, last } = await withAddons([
      (inn) => inn.change.reply((reply) => `${reply} (checked)`),
    ]);
    ai.next({ text: ["First part."] });
    await say(engine, chatId, "Hello");
    const { id } = await last();
    ai.next({ text: ["Second part."] });
    const done = ended(engine, chatId);
    await engine.request("turn.continue", { chatId, messageId: id });
    await done;
    await engine.request("messages.restore", { chatId, messageId: id });
    expect(words(await last())).toBe("First part. Second part.");
  });

  it("drops a shared value set by a change that failed", async () => {
    let got: unknown = "not asked";
    const { engine, ai, chatId, command } = await withAddons([
      (inn) => {
        inn.change.message((_message, story) => {
          inn.shared.set("mood", "angry", story);
          throw new Error("No");
        });
        inn.commands.add({
          name: "mood",
          description: "Reads the mood",
          execute: async (_args, story) => {
            got = await inn.shared.get("test.addon", "mood", story);
          },
        });
      },
    ]);
    ai.next({ text: ["Hi."] });
    await say(engine, chatId, "Hello");
    await command("mood");
    expect(got).toBeUndefined();
  });

  it("keeps a picture that only a tool's result names", async () => {
    const { platform, engine, ai, chatId, calls } = await withAddons([
      (inn) =>
        inn.tools.add({
          name: "paint",
          parameters: NO_ARGS,
          execute: async () => ({
            text: "Painted",
            pictures: [await inn.pictures.add(new Uint8Array(PNG), "image/png")],
          }),
        }),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    expect(await calls()).toEqual(["done: Painted"]);
    const files = await platform.files.list();
    const unused = await platform.db.query(
      "main",
      `SELECT hash FROM files WHERE hash NOT IN (${USED_FILE_HASHES})`,
    );
    expect(files.length).toBeGreaterThan(0);
    expect(unused).toEqual([]);
  });

  it("keeps pictures named only by an open window or a deleted message's state", async () => {
    const { platform, engine, ai, chatId, command, last } = await withAddons([
      (inn) => {
        const bytes = (end: number) => new Uint8Array([...PNG, end]);
        inn.ui.panel({ id: "map", title: "Map", render: () => text("Map") });
        inn.commands.add({
          name: "map",
          description: "Opens the map",
          execute: async () => {
            const { hash } = await inn.pictures.add(bytes(1), "image/png");
            void inn.ui.open("map", { hash }, { as: "floating", remember: true });
          },
        });
        inn.change.afterReply(async (story) => {
          const { hash } = await inn.pictures.add(bytes(2), "image/png");
          story.state.set({ hash });
        });
        inn.commands.add({
          name: "remove",
          description: "Deletes a message",
          execute: (args) => inn.chat.delete(args),
        });
      },
    ]);
    const unused = () =>
      platform.db.query(
        "main",
        `SELECT hash FROM files WHERE mimeType = 'image/png' AND hash NOT IN (${USED_FILE_HASHES})`,
      );
    ai.next({ text: ["Hi."] });
    await say(engine, chatId, "Hello");
    await command("remove", (await last()).id);
    await command("map");
    await expect.poll(async () => (await platform.files.list()).length).toBeGreaterThan(2);
    await expect
      .poll(
        async () =>
          (await platform.db.query("main", "SELECT optionsJson FROM addon_windows")).length,
      )
      .toBe(1);
    expect(await unused()).toEqual([]);
  });
});

describe("a story copied from a message", () => {
  it("doesn't wait for work that belongs to the first story", async () => {
    const painting = byHand<{ text: string }>();
    const { engine, ai, chatId, calls, last } = await withAddons([
      paints(() => painting.promise),
      paintTool,
    ]);
    ai.next({ tool: { name: "paint", args: {} } }, { text: ["Look."] });
    await say(engine, chatId, "Paint it");
    const { id } = await engine.request("chats.fork", { chatId, messageId: (await last()).id });
    const copied = (await engine.request("chats.open", { id })).messages
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool_call");
    expect(copied.map((part) => part.status)).toEqual(["failed"]);
    painting.resolve({ text: "Painted" });
    await expect.poll(calls).toEqual(["done: Painted"]);
  });

  it("keeps an addon off that was off in the first", async () => {
    const { engine, ai, chatId, last, events } = await withAddons([
      (inn) => inn.on("message.added", ({ chatId: id }) => inn.ui.toast(id)),
    ]);
    await engine.request("addons.setStoryEnabled", {
      chatId,
      addonId: "test.addon",
      enabled: false,
    });
    const { id } = await engine.request("chats.fork", { chatId, messageId: (await last()).id });
    const third = await tale(engine, "Finn");
    ai.next({ text: ["Hi."] }, { text: ["Hi."] });
    await say(engine, id, "Hello");
    await say(engine, third, "Hello");
    const told = () => events.flatMap((e) => (e.name === "addon" ? [JSON.stringify(e.data)] : []));
    await expect.poll(() => told().some((text) => text.includes(`"text":"${third}"`))).toBe(true);
    expect(told().some((text) => text.includes(`"text":"${id}"`))).toBe(false);
  });
});

describe("windows", () => {
  const opens =
    (options: Parameters<Inn["ui"]["open"]>[2]): Register =>
    (inn) => {
      inn.ui.panel({ id: "map", title: "Map", render: () => text("Map") });
      inn.commands.add({
        name: "map",
        description: "Opens the map",
        execute: () => {
          void inn.ui.open("map", { zoom: 2 }, options);
        },
      });
      inn.commands.add({
        name: "flood",
        description: "Says too much",
        execute: () => {
          for (let i = 0; i < 400; i += 1) inn.ui.toast("Hello");
        },
      });
    };
  const leaveAndReturn = async (engine: Engine, chatId: string) => {
    await engine.request("chats.show", { id: await tale(engine, "Finn") });
    await engine.request("chats.show", { id: chatId });
  };

  it("come back as they were opened when they are remembered", async () => {
    const { engine, chatId, command, windows } = await withAddons([
      opens({ as: "side", title: "The map", width: 500, remember: true }),
    ]);
    await command("map");
    await expect.poll(async () => (await windows()).length).toBe(1);
    await leaveAndReturn(engine, chatId);
    await expect
      .poll(windows)
      .toMatchObject([{ as: "side", title: "The map", width: 500, data: { zoom: 2 } }]);
  });

  it("come back when the app opens straight into their story", async () => {
    const first = await withAddons([opens({ remember: true })]);
    await first.command("map");
    await expect.poll(async () => (await first.windows()).length).toBe(1);
    await first.platform.close();
    const { engine } = await setup(first.dir, first.ai, { sandbox: first.sandbox });
    await engine.request("chats.show", { id: first.chatId });
    await expect
      .poll(async () => (await engine.request("addons.windows", undefined)).map((win) => win.id))
      .toEqual(["map"]);
  });

  it("stay closed when the user closed them", async () => {
    const { engine, chatId, command, windows, platform } = await withAddons([
      opens({ remember: true }),
    ]);
    await command("map");
    await expect.poll(async () => (await windows()).length).toBe(1);
    await engine.request("addons.closeWindow", { addonId: "test.addon", id: "map" });
    await expect
      .poll(() => platform.db.query("main", "SELECT isOpen FROM addon_windows"))
      .toEqual([{ isOpen: 0 }]);
    await leaveAndReturn(engine, chatId);
    expect(await windows()).toEqual([]);
  });

  it("don't come back for being moved", async () => {
    const { engine, command, windows, platform } = await withAddons([opens({ as: "floating" })]);
    await command("map");
    await expect.poll(async () => (await windows()).length).toBe(1);
    await engine.request("addons.saveWindowRect", {
      addonId: "test.addon",
      id: "map",
      rect: { x: 10, y: 10, width: 300, height: 300 },
    });
    expect(await platform.db.query("main", "SELECT isOpen FROM addon_windows")).toEqual([
      { isOpen: 0 },
    ]);
  });

  it("close when the addon stops working", async () => {
    const { command, windows } = await withAddons([opens({})]);
    await command("map");
    await expect.poll(async () => (await windows()).length).toBe(1);
    await command("flood").catch(() => undefined);
    await expect.poll(windows).toEqual([]);
  });
});

it("a page can redraw while its own action is still working", async () => {
  const work = byHand<void>();
  let isBusy = false;
  const { engine } = await withAddons([
    (inn) =>
      inn.pages.add({
        id: "home",
        title: "Home",
        render: () => text(isBusy ? "Working" : "Ready"),
        onAction: async () => {
          isBusy = true;
          await work.promise;
          isBusy = false;
        },
      }),
    { worksIn: ["page"] },
  ]);
  const page = { addonId: "test.addon", pageId: "home" };
  const acting = engine.request("addons.pageAction", {
    ...page,
    action: { action: "go", inputs: {} },
  });
  await expect.poll(() => isBusy).toBe(true);
  expect(await engine.request("addons.page", page)).toMatchObject({ text: "Working" });
  work.resolve();
  await acting;
});
