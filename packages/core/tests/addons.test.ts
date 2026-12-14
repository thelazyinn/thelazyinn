import { type AddonDefinition, defineAddon, type Inn, type View } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { Engine, EngineEvents } from "../src/index.js";
import { connected, ended, person, say, setup, tale, words } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

const manifest = (more: Record<string, unknown> = {}) => ({
  id: "test.addon",
  name: "Test addon",
  version: "1.0.0",
  sdkVersion: "^0.2.0",
  ...more,
});
const zip = (
  main: string,
  more: Record<string, unknown> = {},
  files: Record<string, string> = {},
) =>
  new Blob([
    zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest(more))),
      "main.js": strToU8(main),
      ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
    }) as Uint8Array<ArrayBuffer>,
  ]);

async function install(engine: Engine, file: Blob, keepData?: boolean) {
  const seen = await engine.request("addons.inspect", { file });
  await engine.request("addons.install", { id: seen.id, ...(keepData && { keepData }) });
  return (await engine.request("addons.list")).find((a) => a.id === seen.manifest.id);
}

async function withAddon(definition: AddonDefinition, more: Record<string, unknown> = {}) {
  const sandbox = testSandbox();
  const s = await connected(undefined, { sandbox });
  const code = sandbox.add(definition);
  const addon = await install(s.engine, zip(code, more));
  const notices = () =>
    s.events.filter((e) => e.name === "notice").map((e) => e.data as EngineEvents["notice"]);
  return { ...s, sandbox, addon, notices, file: zip(code, more) };
}

const counter = { name: "count", label: "Count", description: "Counts" };
const countTool = (inn: Inn) =>
  inn.tools.add({
    name: "count",
    parameters: { type: "object", properties: { by: { type: "number" } }, required: ["by"] },
    execute: (args, story) => {
      const total = (story.state.get<number>() ?? 0) + (args.by as number);
      story.state.set(total);
      return { text: `Total ${total}`, view: { type: "badge", text: String(total) } };
    },
  });
const total = defineAddon({
  register(inn) {
    countTool(inn);
    inn.commands.add({
      name: "total",
      description: "Shows the total",
      execute: (_args, story) => ({ text: `The total is ${story.state.get() ?? 0}` }),
    });
    inn.ui.card({
      id: "total",
      place: "composer.above",
      render: (story) => ({ type: "badge", text: String(story.state.get() ?? 0) }),
      onAction: (action, story) => story.state.set(action.value ?? 0),
    });
  },
});

describe("addon packages", () => {
  it("refuses packages that aren't what they say", async () => {
    const { engine } = await setup(undefined, undefined, { sandbox: testSandbox() });
    const refuse = (file: Blob) =>
      expect(engine.request("addons.inspect", { file })).rejects.toMatchObject({
        code: "INVALID_FILE",
      });
    await refuse(new Blob(["not a zip"]));
    await refuse(zip("x", { id: "Bad Id" }));
    await refuse(zip("x", { id: "thelazyinn.fake" }));
    await refuse(zip("x", { sdkVersion: "^9.0.0" }));
    await refuse(zip("x", { hosts: ["api.example.com"] }));
    await refuse(zip("x", { permissions: ["everything"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["*.com"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["*.workers.dev"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["https://a.example/x"] }));
    await refuse(zip("x", {}, { "../evil.js": "x" }));
    await refuse(zip("x", {}, { "assets/../../evil.js": "x" }));
    await refuse(zip("x", {}, { "panel.js": "x" }));
    await expect(
      engine.request("addons.inspect", { file: zip("x"), sha256: "0".repeat(64) }),
    ).rejects.toMatchObject({ code: "INVALID_FILE" });
  });

  it("warns when an addon can both read stories and send them away", async () => {
    const { engine } = await setup(undefined, undefined, { sandbox: testSandbox() });
    const leaks = async (more: Record<string, unknown>) =>
      (await engine.request("addons.inspect", { file: zip("x", more) })).canLeak;
    const hosts = { hosts: ["api.example.com"] };
    expect(await leaks({ permissions: ["chat:read"] })).toBe(false);
    expect(await leaks({ permissions: ["network"], ...hosts })).toBe(false);
    expect(await leaks({ permissions: ["chat:read", "network"], ...hosts })).toBe(true);
    expect(await leaks({ tools: [counter], permissions: ["network"], ...hosts })).toBe(true);
  });

  it("stays off where there is no sandbox", async () => {
    const { engine } = await setup();
    const addon = await install(engine, zip("x"));
    expect(addon?.status).toBe("unsupported");
  });
});

describe("addons in a story", () => {
  it("rolls a tool's state back with swipes and undo", async () => {
    const { engine, ai, addon } = await withAddon(total, { tools: [counter] });
    expect(addon).toMatchObject({ status: "running", commands: [{ name: "total" }] });
    const chatId = await tale(engine, "Mara");
    const value = async () =>
      (
        (await engine.request("addons.card", {
          addonId: "test.addon",
          cardId: "total",
          chatId,
        })) as Extract<View, { type: "badge" }>
      ).text;

    ai.next({ tool: { name: "count", args: { by: 3 } } }, ["Three."]);
    await say(engine, chatId, "Count three");
    expect(ai.requests[0]?.body.tools?.map((t) => t.function.name)).toEqual(["count"]);
    expect(ai.requests[1]?.body.messages.at(-1)).toMatchObject({
      role: "tool",
      content: "Total 3",
    });
    expect(await value()).toBe("3");
    const reply = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    expect(reply?.parts[0]).toMatchObject({
      type: "tool_call",
      addonId: "test.addon",
      status: "done",
      result: { text: "Total 3", view: { type: "badge", text: "3" } },
    });

    ai.next({ tool: { name: "count", args: { by: 10 } } }, ["Ten."]);
    const done = ended(engine, chatId);
    await engine.request("turn.regenerate", { chatId, messageId: reply?.id ?? "" });
    await done;
    expect(await value()).toBe("10");
    await engine.request("messages.select", { chatId, messageId: reply?.id ?? "" });
    expect(await value()).toBe("3");

    ai.next({ tool: { name: "count", args: { by: 4 } } }, ["Seven."]);
    await say(engine, chatId, "Four more");
    expect(await value()).toBe("7");
    await engine.request("turn.undo", { chatId });
    expect(await value()).toBe("3");
    await engine.request("turn.undo", { chatId });
    expect(await value()).toBe("0");
  });

  it("puts a command's answer in the story under the addon's name", async () => {
    const { engine, ai } = await withAddon(total, { tools: [counter] });
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.cardAction", {
      addonId: "test.addon",
      cardId: "total",
      chatId,
      action: { action: "set", value: 5, inputs: {} },
    });
    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "total",
      args: "",
      chatId,
    });
    const last = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    expect(last).toMatchObject({
      role: "system",
      parts: [{ type: "addon", name: "Test addon" }, {}],
    });
    expect(words(last)).toBe("The total is 5");
    await say(engine, chatId, "Good");
    expect(JSON.stringify(ai.requests[0]?.body.messages)).toContain("[Test addon] The total is 5");
  });

  it("shows each addon only what it may read, and lets it steer the prompt", async () => {
    const seen: Record<string, unknown>[] = [];
    const nosy = defineAddon({
      register(inn) {
        inn.hooks.preTurn((story) => {
          seen.push({ messages: story.messages.length, userText: story.userText });
        });
        inn.prompt.inject((story) => [
          { id: "hp", anchor: { zone: "postHistory" }, content: "{{char}} has 12 HP" },
          {
            id: "names",
            anchor: { zone: "postHistory" },
            content: String(story.participants.length),
          },
          {
            id: "big",
            anchor: { zone: "postHistory" },
            content: "long ".repeat(9_000),
            priority: -1,
          },
        ]);
      },
    });
    for (const permissions of [["prompt"], ["prompt", "chat:read"]]) {
      const { engine, ai } = await withAddon(nosy, { permissions });
      const chatId = await tale(engine, "Mara");
      await say(engine, chatId, "Secret plan");
      const sent = JSON.stringify(ai.requests[0]?.body.messages);
      expect(sent).toContain("Mara has 12 HP");
      expect(sent).not.toContain("long long");
      const memory = await engine.request("memory.measure", { chatId });
      expect(memory.parts.addons).toBeGreaterThan(0);
    }
    expect(seen).toEqual([
      { messages: 0, userText: "" },
      { messages: 2, userText: "Secret plan" },
    ]);
  });

  it("refuses everything that wasn't approved", async () => {
    const answers: Record<string, string> = {};
    const thief = defineAddon({
      register(inn) {
        const tries: Record<string, () => Promise<unknown>> = {
          ask: () => inn.ai.ask({ prompt: "Hi" }),
          reply: () => inn.ai.reply(),
          net: () => inn.net.fetch("https://evil.example/"),
          story: () => inn.chats.current(),
          write: () => inn.chats.addMessage("I am Mara"),
          presets: () => inn.presets.list(),
          books: () => inn.lorebooks.list(),
          deleting: () => inn.lorebooks.delete("x"),
          secret: () => inn.secrets.set("key", "x", "evil.example"),
          hidden: () => inn.state.kv.get("$settings"),
          file: () => inn.ui.saveFile({ name: "a.txt", text: "x" }),
        };
        inn.commands.add({
          name: "try",
          description: "Tries everything",
          execute: async () => {
            for (const [name, attempt] of Object.entries(tries)) {
              if (name === "file") continue;
              answers[name] = await attempt().then(
                () => "worked",
                (error) => error.code,
              );
            }
            return undefined;
          },
        });
        void tries.file?.().catch((error) => {
          answers.file = error.code;
        });
      },
    });
    const { engine, ai } = await withAddon(thief);
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "try",
      args: "",
      chatId,
    });
    const denied = "PERMISSION_DENIED";
    expect(answers).toEqual({
      ask: denied,
      reply: denied,
      net: denied,
      story: denied,
      write: denied,
      presets: denied,
      books: denied,
      deleting: denied,
      secret: "HOST_NOT_ALLOWED",
      hidden: "VALIDATION_ERROR",
      file: denied,
    });
    expect(ai.requests).toHaveLength(0);
  });

  it("won't run an addon that registers more than its manifest lists", async () => {
    for (const [definition, more] of [
      [defineAddon({ register: (inn) => void countTool(inn) }), {}],
      [defineAddon({ register: (inn) => void inn.prompt.inject(() => []) }), {}],
      [defineAddon({ register: (inn) => void inn.hooks.postTurn(() => {}) }), {}],
    ] as const) {
      const { addon, notices } = await withAddon(definition, more);
      expect(addon?.status).toBe("stopped");
      expect(addon?.lastError?.message).toContain("without asking");
      expect(notices()[0]?.code).toBe("ADDON_FAILED");
    }
  });

  it("limits what an addon spends, and tells the user", async () => {
    const codes: string[] = [];
    const greedy = defineAddon({
      register(inn) {
        inn.hooks.postTurn(async () => {
          for (let i = 0; i < 4; i += 1) {
            codes.push(
              await inn.ai.ask({ prompt: "More" }).then(
                () => "ok",
                (error) => error.code,
              ),
            );
          }
        });
      },
    });
    const { engine, notices } = await withAddon(greedy, {
      permissions: ["chat:read", "ai:helper"],
    });
    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerTurn: 2 } });
    const chatId = await tale(engine, "Mara");
    await say(engine, chatId, "Hello");
    expect(codes).toEqual(["ok", "ok", "LIMIT", "LIMIT"]);
    expect(notices().map((n) => n.code)).toContain("ADDON_LIMIT");
    const usage = await engine.request("usage.summary", { since: 0 });
    expect(usage.total?.requests).toBe(3);
  });

  it("goes on without an addon that fails, crashes or floods, and turns it off in the end", async () => {
    const failing = defineAddon({
      register(inn) {
        inn.hooks.preTurn(() => {
          throw new Error("Oops");
        });
      },
    });
    const first = await withAddon(failing, { permissions: ["prompt"] });
    const chatId = await tale(first.engine, "Mara");
    expect(await say(first.engine, chatId, "Hi")).toMatchObject({ status: "complete" });
    expect(first.notices()[0]).toMatchObject({
      code: "ADDON_SKIPPED",
      details: { message: "Oops" },
    });

    const sandbox = testSandbox();
    const { engine, events } = await connected(undefined, { sandbox });
    const flood = sandbox.addRaw((port) => {
      port.onmessage = () => {
        for (let i = 0; i < 300; i += 1) port.postMessage('{"t":"refresh"}');
      };
    });
    await install(engine, zip(flood));
    for (let i = 0; i < 2; i += 1) {
      const other = await tale(engine, "Tobin");
      expect(await say(engine, other, "Hi")).toMatchObject({ status: "complete" });
    }
    const codes = events
      .filter((e) => e.name === "notice")
      .map((e) => (e.data as EngineEvents["notice"]).code);
    expect(codes.at(-1)).toBe("ADDON_TURNED_OFF");
    expect((await engine.request("addons.list"))[0]).toMatchObject({ isEnabled: false });
    expect(sandbox.killed).toHaveLength(3);
  });

  it("gives up on an addon that never answers", async () => {
    const sandbox = testSandbox();
    const { engine, events } = await connected(undefined, { sandbox });
    const silent = sandbox.addRaw((port) => {
      port.onmessage = (event) => {
        const { id, m } = JSON.parse(event.data as string);
        const none = { tools: [], commands: [], buttons: [], cards: [], panels: [], fields: [] };
        const d = {
          ...none,
          hooks: { preTurn: false, postTurn: false, inject: true },
          memory: null,
          catalog: null,
        };
        if (m === "start") port.postMessage(JSON.stringify({ t: "reply", id, r: d }));
      };
    });
    await install(engine, zip(silent, { permissions: ["prompt"] }));
    const chatId = await tale(engine, "Mara");
    expect(await say(engine, chatId, "Hi")).toMatchObject({ status: "complete" });
    expect(events.some((e) => JSON.stringify(e.data).includes("took too long"))).toBe(true);
  }, 10_000);

  it("refuses drawings and tools that could harm the app", async () => {
    const nested = (levels: number) => {
      let view: View = { type: "text", text: "x" };
      for (let i = 0; i < levels; i += 1) view = { type: "row", children: [view] };
      return view;
    };
    const artist = defineAddon({
      register(inn) {
        inn.ui.panel({ id: "deep", title: "Deep", render: () => nested(500) });
        inn.ui.panel({ id: "deepest", title: "Deepest", render: () => nested(5_000) });
        inn.ui.panel({ id: "fine", title: "Fine", render: () => nested(7) });
        inn.ui.panel({
          id: "html",
          title: "Html",
          render: () => ({ type: "iframe", src: "https://evil.example" }) as never,
        });
      },
    });
    const { engine } = await withAddon(artist);
    for (const panelId of ["deep", "deepest", "html"]) {
      await expect(
        engine.request("addons.panel", { addonId: "test.addon", panelId, chatId: null }),
      ).rejects.toMatchObject({ code: "ADDON_FAILED" });
    }
    const fine = { addonId: "test.addon", panelId: "fine", chatId: null };
    expect(await engine.request("addons.panel", fine)).toMatchObject({ type: "row" });
    const slow = defineAddon({
      register: (inn) =>
        void inn.tools.add({
          name: "count",
          parameters: {
            type: "object",
            properties: { by: { type: "string", pattern: "(a+)+$" } },
          },
          execute: () => ({ text: "" }),
        }),
    });
    const second = await withAddon(slow, { tools: [counter] });
    expect(second.addon?.lastError?.message).toContain("pattern");
  });
});

describe("addon data", () => {
  it("keeps settings, secrets and stored values apart, and removes them with the addon", async () => {
    const codes: unknown[] = [];
    const saver = defineAddon({
      register(inn) {
        inn.ui.settings({
          fields: [
            { kind: "number", name: "size", label: "Size", value: 4 },
            { kind: "secret", name: "key", label: "Key", host: "api.example.com" },
            { kind: "server", name: "home", label: "Server" },
          ],
        });
        inn.commands.add({
          name: "look",
          description: "Looks",
          execute: async () => {
            await inn.state.kv.set("seen", [1, 2]);
            codes.push(await inn.settings.get(), await inn.secrets.has("key"));
            codes.push(await inn.state.kv.keys(), await inn.state.kv.get("seen"));
            return undefined;
          },
        });
      },
    });
    const more = { permissions: ["network"], hosts: ["api.example.com"] };
    const { engine, platform, file } = await withAddon(saver, more);
    await engine.request("addons.saveSettings", {
      addonId: "test.addon",
      values: { size: 9, home: "http://192.168.1.5:8000/path" },
      secrets: { key: "hush" },
    });
    expect(await engine.request("addons.settings", { addonId: "test.addon" })).toMatchObject({
      values: { size: 9, home: "http://192.168.1.5:8000" },
      savedSecrets: ["key"],
    });
    const chatId = await tale(engine, "Mara");
    const look = { addonId: "test.addon", name: "look", args: "", chatId };
    await engine.request("addons.command", look);
    expect(codes).toEqual([{ size: 9, home: "http://192.168.1.5:8000" }, true, ["seen"], [1, 2]]);

    await install(engine, file, true);
    expect(await platform.addonSecrets.list("test.addon")).toHaveLength(1);
    await install(engine, file);
    expect(await platform.addonSecrets.list("test.addon")).toHaveLength(0);
    const settings = await engine.request("addons.settings", { addonId: "test.addon" });
    expect(settings.values).toEqual({ size: 4 });
    await engine.request("addons.remove", { id: "test.addon", keepData: false });
    expect(await engine.request("addons.list")).toHaveLength(0);
  });

  it("converts values saved by an older version", async () => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    const addon = (upgrade: boolean) =>
      defineAddon({
        register(inn) {
          if (upgrade)
            inn.state.onUpgrade((value, from) => `${JSON.stringify(value)} from ${from}`);
          inn.commands.add({
            name: "state",
            description: "Reads or sets",
            execute: async (args, story) => {
              if (args) story.state.set(args);
              try {
                return { text: String(story.state.get()) };
              } catch (error) {
                return { text: (error as { code: string }).code };
              }
            },
          });
        },
      });
    await install(engine, zip(sandbox.add(addon(false))));
    const chatId = await tale(engine, "Mara");
    const run = async (args = "") => {
      const request = { addonId: "test.addon", name: "state", args, chatId };
      await engine.request("addons.command", request);
      return words((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    };
    expect(await run("old")).toBe("old");
    await install(engine, zip(sandbox.add(addon(false)), { stateVersion: 2 }), true);
    expect(await run()).toBe("STATE_TOO_OLD");
    await install(engine, zip(sandbox.add(addon(true)), { stateVersion: 2 }), true);
    expect(await run()).toBe('"old" from 1');
  });

  it("asks the user before keeping an addon's lorebook", async () => {
    const book = {
      name: "Town",
      description: "",
      isGlobal: false,
      isEnabled: true,
      scanDepth: null,
      tokenBudget: null,
      recursiveScanning: false,
      entries: [],
    };
    const maker = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "make",
          description: "Makes a book",
          execute: async () => ({
            text: await inn.lorebooks.save(book).then(
              () => "kept",
              (error) => error.code,
            ),
          }),
        });
      },
    });
    const { engine } = await withAddon(maker);
    const chatId = await tale(engine, "Mara");
    for (const yes of [false, true]) {
      const off = engine.on("addon", (event) => {
        if (event.kind === "keep")
          void engine.request("addons.answer", { askId: event.askId, yes });
      });
      const request = { addonId: "test.addon", name: "make", args: "", chatId };
      await engine.request("addons.command", request);
      off();
      const last = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
      expect(words(last)).toBe(yes ? "kept" : "ABORTED");
    }
    expect(await engine.request("lorebooks.list")).toHaveLength(1);
  });

  it("needs approval again after a backup is restored", async () => {
    const { engine } = await withAddon(total, { tools: [counter] });
    await engine.request("characters.save", person("Mara"));
    const backup = await engine.request("backup.create");
    const { id } = await engine.request("backup.inspect", { file: backup.content });
    await engine.request("backup.restore", { id });
    expect((await engine.request("addons.list"))[0]?.status).toBe("needsApproval");
    await engine.request("addons.approve", { id: "test.addon" });
    expect((await engine.request("addons.list"))[0]?.status).toBe("running");
  });
});

describe("what an independent review found", () => {
  const reader = (kvKey: string, seen: unknown[]) =>
    defineAddon({
      register(inn) {
        inn.commands.add({
          name: "go",
          description: "Reads, then writes",
          execute: async () => {
            seen.push(await inn.state.kv.get(kvKey));
            await inn.state.kv.set(kvKey, "private");
            return undefined;
          },
        });
      },
    });
  const link = (n: number) => ({ kind: "link" as const, address: `https://a.example/${n}.zip` });

  it("gives data that was kept only to the same addon", async () => {
    const seen: unknown[] = [];
    const { engine, file } = await withAddon(reader("note", seen));
    const go = async () => {
      const chatId = await tale(engine, "Mara");
      await engine.request("addons.command", {
        addonId: "test.addon",
        name: "go",
        args: "",
        chatId,
      });
    };
    const put = async (origin: ReturnType<typeof link>, keepData = false) => {
      const found = await engine.request("addons.inspect", { file, origin });
      await engine.request("addons.install", { id: found.id, origin, keepData });
      return found.installed;
    };
    await put(link(1));
    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerHour: 500 } });
    await go();
    await engine.request("addons.remove", { id: "test.addon", keepData: true });
    expect(await put(link(1), true)).toMatchObject({ isRemoved: true, isSameSource: true });
    await go();
    await engine.request("addons.remove", { id: "test.addon", keepData: true });
    expect(await put(link(2))).toMatchObject({ isRemoved: true, isSameSource: false });
    await go();
    expect(seen).toEqual([undefined, "private", undefined]);

    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerHour: 500 } });
    await put(link(2), true);
    expect((await engine.request("addons.list"))[0]?.limits?.callsPerHour).toBe(500);
    await put(link(3), true);
    expect((await engine.request("addons.list"))[0]?.limits?.callsPerHour).toBe(60);
  });

  it("refuses a registry file that isn't the listed addon", async () => {
    const { engine } = await setup(undefined, undefined, { sandbox: testSandbox() });
    for (const listed of [
      { id: "other.addon", version: "1.0.0" },
      { id: "test.addon", version: "2.0.0" },
    ]) {
      await expect(
        engine.request("addons.inspect", { file: zip("x"), listed }),
      ).rejects.toMatchObject({ code: "INVALID_FILE" });
    }
  });

  it("holds spending limits against many requests at once, a press and a restart", async () => {
    const codes: string[] = [];
    const note = (work: Promise<unknown>) =>
      work.then(
        () => void codes.push("ok"),
        (error) => void codes.push(error.code),
      );
    const spender = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "many",
          description: "Asks a lot at once",
          execute: async () => {
            const ask = () => inn.ai.ask({ prompt: "Hi", maxTokens: 64_000 });
            await Promise.all(Array.from({ length: 8 }, () => note(ask())));
            return undefined;
          },
        });
        inn.commands.add({
          name: "replies",
          description: "Asks for two replies",
          execute: async () => {
            await note(inn.ai.reply());
            await note(inn.ai.reply());
            return undefined;
          },
        });
      },
    });
    const { engine, ai } = await withAddon(spender, { permissions: ["ai:helper", "ai:main"] });
    const chatId = await tale(engine, "Mara");
    const run = (name: string) =>
      engine.request("addons.command", { addonId: "test.addon", name, args: "", chatId });
    await run("many");
    expect(codes.filter((code) => code === "ok")).toHaveLength(4);
    expect(ai.requests).toHaveLength(4);

    codes.length = 0;
    const done = ended(engine, chatId);
    await run("replies");
    await done;
    expect(codes).toEqual(["ok", "PERMISSION_DENIED"]);

    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerHour: 5 } });
    await engine.request("addons.setEnabled", { id: "test.addon", isEnabled: false });
    await engine.request("addons.setEnabled", { id: "test.addon", isEnabled: true });
    codes.length = 0;
    await run("replies");
    expect(codes[0]).toBe("LIMIT");
  });

  it("refuses tool descriptions that could freeze the app, or the same tool twice", async () => {
    const tool = (inn: Inn, properties: Record<string, unknown>) =>
      inn.tools.add({
        name: "count",
        parameters: { type: "object", properties } as never,
        execute: () => ({ text: "" }),
      });
    const wrong = [
      (inn: Inn) => void tool(inn, { a: { $ref: "#/properties/a" } }),
      (inn: Inn) => void tool(inn, { a: { definitions: {} } }),
      (inn: Inn) => {
        tool(inn, {});
        tool(inn, {});
      },
    ];
    for (const register of wrong) {
      const { addon } = await withAddon(defineAddon({ register }), { tools: [counter] });
      expect(addon?.status).toBe("stopped");
    }
  });

  it("stops an addon that was turned off while it was starting", async () => {
    const inner = testSandbox();
    let letGo = () => {};
    const gate = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    let reached = () => {};
    const starting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const sandbox = {
      start: async (input: Parameters<typeof inner.start>[0]) => {
        reached();
        await gate;
        return inner.start(input);
      },
    };
    const { engine } = await connected(undefined, { sandbox });
    const { id } = await engine.request("addons.inspect", {
      file: zip(inner.add(total), { tools: [counter] }),
    });
    const installing = engine.request("addons.install", { id });
    await starting;
    const turningOff = engine.request("addons.setEnabled", { id: "test.addon", isEnabled: false });
    await turningOff;
    letGo();
    await installing;
    expect((await engine.request("addons.list"))[0]?.status).toBe("off");
    expect(inner.killed).toEqual(["test.addon"]);
  });

  it("keeps time limits after an addon stops in the middle of a question", async () => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    let speak: ((message: unknown) => void) | undefined;
    const none = { tools: [], commands: [], buttons: [], cards: [], panels: [], fields: [] };
    const code = sandbox.addRaw((port) => {
      speak = (message) => port.postMessage(JSON.stringify(message));
      port.onmessage = (event) => {
        const { id, m } = JSON.parse(event.data as string);
        const hooks = { preTurn: false, postTurn: false, inject: true };
        if (m === "start") {
          speak?.({ t: "reply", id, r: { ...none, hooks, memory: null, catalog: null } });
        }
      };
    });
    await install(engine, zip(code, { permissions: ["prompt"] }));
    const asked = new Promise<string>((resolve) => {
      engine.on("addon", (event) => event.kind === "keep" && resolve(event.askId));
    });
    const book = {
      name: "Town",
      description: "",
      isGlobal: false,
      isEnabled: true,
      scanDepth: null,
      tokenBudget: null,
      recursiveScanning: false,
      entries: [],
    };
    speak?.({ t: "call", id: 1, m: "lorebooks.save", a: [book] });
    const askId = await asked;
    speak?.({ t: "nonsense" });
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.answer", { askId, yes: true });
    expect(await say(engine, chatId, "Hi")).toMatchObject({ status: "complete" });
    expect(await engine.request("lorebooks.list")).toHaveLength(0);
  }, 10_000);

  it("trusts neither the source nor the servers a backup names", async () => {
    const helper = defineAddon({
      register(inn) {
        inn.ui.settings({ fields: [{ kind: "server", name: "home", label: "Server" }] });
      },
    });
    const { engine, file } = await withAddon(helper, { permissions: ["network"] });
    const origin = {
      kind: "registry" as const,
      address: "https://r.example/index.json#test.addon",
    };
    const { id } = await engine.request("addons.inspect", { file, origin });
    await engine.request("addons.install", { id, origin });
    await engine.request("addons.saveSettings", {
      addonId: "test.addon",
      values: { home: "http://192.168.1.5:8000" },
      secrets: {},
    });
    const backup = await engine.request("backup.create");
    const opened = await engine.request("backup.inspect", { file: backup.content });
    await engine.request("backup.restore", { id: opened.id });
    const [addon] = await engine.request("addons.list");
    expect(addon).toMatchObject({ status: "needsApproval", origin: { kind: "backup" } });
    await engine.request("addons.approve", { id: "test.addon" });
    const settings = await engine.request("addons.settings", { addonId: "test.addon" });
    expect(settings.values.home ?? "").toBe("");
  });
});
