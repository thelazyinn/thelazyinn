import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import {
  type AddonDefinition,
  defineAddon,
  type Inn,
  type JsonValue,
  type View,
} from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import rpgToolsManifest from "../../addons/rpg-tools/manifest.json" with { type: "json" };
import rpgToolsAddon from "../../addons/rpg-tools/src/index.js";
import { FRAME_SCRIPT } from "../src/addons/frame.js";
import {
  type DependencyResolver,
  type Engine,
  type EngineEvents,
  sha256Hex,
} from "../src/index.js";
import { connected, ended, person, say, setup, tale, words } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

const manifest = (more: Record<string, unknown> = {}) => ({
  id: "test.addon",
  name: "Test addon",
  version: "1.0.0",
  sdkVersion: "^0.3.0",
  worksIn: ["story"],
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

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("It's missing");
  return value;
}

const EMPTY_REGISTERED = {
  tools: [],
  commands: [],
  buttons: [],
  parts: [],
  looks: [],
  marks: [],
  takeover: null,
  panels: [],
  pages: [],
  change: {
    message: false,
    speaker: false,
    prompt: false,
    tools: false,
    toolCall: false,
    toolResult: false,
    liveText: false,
    reply: false,
    afterReply: false,
  },
  presetAdditions: [],
  inject: false,
  fields: [],
  memory: null,
  catalog: null,
  pictureWriters: [],
  painters: [],
  sharedAllow: [],
  sharedOffers: [],
};

async function install(
  engine: Engine,
  file: Blob,
  opts: { keepData?: boolean; resolve?: DependencyResolver } = {},
) {
  const seen = await engine.request("addons.inspect", {
    file,
    ...(opts.resolve && { resolve: opts.resolve }),
  });
  await engine.request("addons.install", {
    id: seen.id,
    ...(opts.keepData && { keepData: opts.keepData }),
  });
  return (await engine.request("addons.list")).find((a) => a.id === seen.manifest.id);
}

async function withAddon(
  definition: AddonDefinition,
  more: Record<string, unknown> = {},
  files: Record<string, string> = {},
) {
  const sandbox = testSandbox();
  const s = await connected(undefined, { sandbox });
  const code = sandbox.add(definition);
  const file = zip(code, more, files);
  const addon = await install(s.engine, file);
  const notices = () =>
    s.events.filter((e) => e.name === "notice").map((e) => e.data as EngineEvents["notice"]);
  return { ...s, sandbox, addon, notices, file };
}

const counter = { name: "count", label: "Count", description: "Counts" };
const countTool = (inn: Inn) =>
  inn.tools.add({
    name: "count",
    parameters: { type: "object", properties: { by: { type: "number" } }, required: ["by"] },
    execute: (args, story) => {
      const total = (story.state.get<number>() ?? 0) + (args.by as number);
      story.state.set(total);
      return { text: `Total ${total}`, data: { total } };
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
    inn.draw.part("chat.aboveBox", {
      how: "before",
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
    await refuse(zip("x", { sdkVersion: "^0.2.0" }));
    await refuse(zip("x", { sdkVersion: "^9.0.0" }));
    await refuse(zip("x", { worksIn: [] }));
    await refuse(zip("x", { hosts: ["api.example.com"] }));
    await refuse(zip("x", { chatCss: "chat.css" }, { "chat.css": "p{}" }));
    await refuse(zip("x", { permissions: ["everything"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["*.com"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["*.workers.dev"] }));
    await refuse(zip("x", { permissions: ["network"], hosts: ["https://a.example/x"] }));
    await refuse(zip("x", {}, { "../evil.js": "x" }));
    await refuse(zip("x", {}, { "assets/../../evil.js": "x" }));
    await refuse(zip("x", {}, { "undeclared.js": "x" }));
    await refuse(zip("x", { requires: [{ id: "test.addon", version: "^1.0.0" }] }));
    await expect(
      engine.request("addons.inspect", { file: zip("x"), sha256: "0".repeat(64) }),
    ).rejects.toMatchObject({ code: "INVALID_FILE" });
  });

  it("warns when an addon can both read stories and send them away", async () => {
    const { engine } = await setup(undefined, undefined, { sandbox: testSandbox() });
    const leaks = async (more: Record<string, unknown>, files: Record<string, string> = {}) =>
      (await engine.request("addons.inspect", { file: zip("x", more, files) })).canLeak;
    const hosts = { hosts: ["api.example.com"] };
    expect(await leaks({ permissions: ["story.read"] })).toBe(false);
    expect(await leaks({ permissions: ["network"], ...hosts })).toBe(false);
    expect(await leaks({ permissions: ["story.read", "network"], ...hosts })).toBe(true);
    expect(await leaks({ permissions: ["library.read", "network"], ...hosts })).toBe(true);
    expect(await leaks({ tools: [counter], permissions: ["network"], ...hosts })).toBe(true);
    expect(
      await leaks(
        { permissions: ["story.read"], frames: [{ id: "board", file: "board.js" }] },
        { "board.js": "export default () => {};" },
      ),
    ).toBe(true);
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
    const partId = addon?.parts[0]?.id ?? "";
    const chatId = await tale(engine, "Mara");
    const value = async () =>
      (
        (await engine.request("addons.part", {
          addonId: "test.addon",
          partId,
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
      result: { text: "Total 3", data: { total: 3 } },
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
    const { engine, ai, addon } = await withAddon(total, { tools: [counter] });
    const partId = addon?.parts[0]?.id ?? "";
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.partAction", {
      addonId: "test.addon",
      partId,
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
        inn.prompt.inject((story) => {
          seen.push({
            messages: story.messages.length,
            hasPortraitField: story.participants.every((p) => "portrait" in p),
          });
          return [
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
          ];
        });
      },
    });
    for (const permissions of [["prompt"], ["prompt", "story.read"]]) {
      const { engine, ai } = await withAddon(nosy, { permissions });
      const chatId = await tale(engine, "Mara");
      await say(engine, chatId, "Secret plan");
      const sent = JSON.stringify(ai.requests[0]?.body.messages);
      expect(sent).toContain("Mara has 12 HP");
      expect(sent).not.toContain("long long");
      const memory = await engine.request("memory.measure", { chatId });
      expect(memory.parts.addons).toBeGreaterThan(0);
    }
    // First two calls (turn + memory.measure) had no story.read -> 0 messages; next two had story.read -> >0 messages
    expect(seen[0]).toEqual({ messages: 0, hasPortraitField: true });
    expect((seen[2]?.messages as number) > 0).toBe(true);
  });

  it("enforces every one of the 9 permissions when missing (plus closed holes)", async () => {
    // 1. Missing story.read, story.write, chat.control, prompt, ai, library.read, library.write, network
    const answers: Record<string, string> = {};
    const thief = defineAddon({
      register(inn) {
        const tries: Record<string, () => Promise<unknown>> = {
          page: () => inn.chat.page(),
          composerGet: () => inn.chat.composer.get(),
          add: () => inn.chat.add({ text: "I am Mara" }),
          reply: () => inn.chat.reply(),
          lastPrompt: () => inn.chat.lastPrompt(),
          memoryMeasure: () => inn.chat.memory.measure(),
          memoryStart: () => inn.chat.memory.setStart(null),
          ask: () => inn.ai.ask({ prompt: "Hi" }),
          characters: () => inn.library.characters(),
          personas: () => inn.library.personas(),
          presetsList: () => inn.library.presets.list(),
          presetsDelete: () => inn.library.presets.delete("x"),
          booksList: () => inn.library.lorebooks.list(),
          booksDelete: () => inn.library.lorebooks.delete("x"),
          net: () => inn.net.fetch("https://evil.example/"),
          secretSet: () => inn.secrets.set("key", "x", "evil.example"),
          secretList: () => inn.secrets.listKeys(),
          hidden: () => inn.state.kv.get("$settings"),
          fileOutsidePress: () => inn.ui.saveFile({ name: "a.txt", text: "x" }),
        };
        inn.commands.add({
          name: "try",
          description: "Tries everything",
          execute: async () => {
            for (const [name, attempt] of Object.entries(tries)) {
              if (name === "fileOutsidePress") continue;
              answers[name] = await attempt().then(
                () => "worked",
                (error) => error.code,
              );
            }
            return undefined;
          },
        });
        void tries.fileOutsidePress?.().catch((error) => {
          answers.fileOutsidePress = error.code;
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
      page: denied,
      composerGet: denied,
      add: denied,
      reply: denied,
      lastPrompt: denied,
      memoryMeasure: denied,
      memoryStart: denied,
      ask: denied,
      characters: denied,
      personas: denied,
      presetsList: denied,
      presetsDelete: denied,
      booksList: denied,
      booksDelete: denied,
      net: denied,
      secretSet: denied,
      secretList: denied,
      hidden: "VALIDATION_ERROR",
      fileOutsidePress: denied,
    });
    expect(ai.requests).toHaveLength(0);

    // 2. Closed hole: composer.get requires BOTH chat.control AND story.read
    let composerCode = "";
    const controlOnly = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "peek",
          description: "Peeks at draft",
          execute: async () => {
            composerCode = await inn.chat.composer.get().then(
              () => "worked",
              (error) => error.code,
            );
            return undefined;
          },
        });
      },
    });
    const s2 = await withAddon(controlOnly, { permissions: ["chat.control"] });
    const c2 = await tale(s2.engine, "Mara");
    await s2.engine.request("chats.show", { id: c2 });
    await s2.engine.request("addons.command", {
      addonId: "test.addon",
      name: "peek",
      args: "",
      chatId: c2,
    });
    expect(composerCode).toBe("PERMISSION_DENIED");

    // 3. Closed hole: frame.picture requires story.read for pictures the addon didn't make
    const s3 = await withAddon(
      defineAddon({ register() {} }),
      { frames: [{ id: "f", file: "f.js" }] },
      { "f.js": "export default () => {};" },
    );
    const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
      type: "image/png",
    });
    const { hash } = await s3.engine.request("files.add", { file: png });
    await expect(
      s3.engine.request("addons.frameCall", {
        addonId: "test.addon",
        frameId: "f",
        method: "frame.picture",
        args: [{ hash }],
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("story.read") });

    // 4. Missing chat.look & registration checks for prompt, story.read, chat.look, network
    for (const [definition, more] of [
      [defineAddon({ register: (inn) => void countTool(inn) }), {}],
      [defineAddon({ register: (inn) => void inn.prompt.inject(() => []) }), {}],
      [defineAddon({ register: (inn) => void inn.change.afterReply(() => {}) }), {}],
      [
        defineAddon({
          register: (inn) => void inn.draw.part("message.body", { how: "hide" }),
        }),
        {},
      ],
      [defineAddon({ register: (inn) => void inn.draw.look([{ look: { align: "left" } }]) }), {}],
      [
        defineAddon({
          register: (inn) => void inn.draw.marks({ find: () => [] }),
        }),
        { permissions: ["chat.look"] }, // missing story.read
      ],
      [
        defineAddon({
          register: (inn) => void inn.change.message(() => undefined),
        }),
        { permissions: ["prompt"] }, // missing story.read
      ],
      [
        defineAddon({
          register: (inn) =>
            void inn.settings.define([{ kind: "server", name: "s", label: "Server" }]),
        }),
        {},
      ],
    ] as const) {
      const { addon, notices } = await withAddon(definition, more);
      expect(addon?.status).toBe("stopped");
      expect(addon?.lastError?.message).toContain("without asking");
      expect(notices()[0]?.code).toBe("ADDON_FAILED");
    }
  });

  it("closed hole: info.call gives an addon its own tool calls without story.read, but hides others'", async () => {
    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });
    const seen: Record<string, unknown> = {};

    const owner = defineAddon({
      register(inn) {
        countTool(inn);
        inn.draw.part("message.footer", {
          how: "after",
          render: (_story, info) => {
            seen.owner = { hasMsg: Boolean(info.message), hasCall: Boolean(info.call) };
            return null;
          },
        });
      },
    });
    const bystander = defineAddon({
      register(inn) {
        inn.draw.part("message.footer", {
          how: "after",
          render: (_story, info) => {
            seen.bystander = { hasMsg: Boolean(info.message), hasCall: Boolean(info.call) };
            return null;
          },
        });
      },
    });

    const a1 = await install(engine, zip(sandbox.add(owner), { id: "a.owner", tools: [counter] }));
    const a2 = await install(engine, zip(sandbox.add(bystander), { id: "b.bystander" }));
    const chatId = await tale(engine, "Mara");
    ai.next({ tool: { name: "count", args: { by: 2 } } }, ["Two."]);
    await say(engine, chatId, "Go");
    const reply = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    const callId = reply?.parts.find((p) => p.type === "tool_call")?.id;
    expect(callId).toBeTruthy();

    await engine.request("addons.part", {
      addonId: "a.owner",
      partId: a1?.parts[0]?.id ?? "",
      chatId,
      messageId: reply?.id,
      callId,
    });
    await engine.request("addons.part", {
      addonId: "b.bystander",
      partId: a2?.parts[0]?.id ?? "",
      chatId,
      messageId: reply?.id,
      callId,
    });
    expect(seen.owner).toEqual({ hasMsg: false, hasCall: true });
    expect(seen.bystander).toEqual({ hasMsg: false, hasCall: false });
  });

  it("limits what an addon spends, and tells the user", async () => {
    const codes: string[] = [];
    const greedy = defineAddon({
      register(inn) {
        inn.change.afterReply(async () => {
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
      permissions: ["story.read", "ai"],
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
        inn.change.message(() => {
          throw new Error("Oops");
        });
      },
    });
    const first = await withAddon(failing, { permissions: ["prompt", "story.read"] });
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
        if (m === "start") {
          port.postMessage(
            JSON.stringify({ t: "reply", id, r: { ...EMPTY_REGISTERED, inject: true } }),
          );
        }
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

describe("job IDs, shared feed, frames and requires (SDK 0.3)", () => {
  it("isolates concurrent jobs by jobId and rejects unknown/finished job IDs", async () => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    let capturedPressJob: string | undefined;
    let onPressEntered: (() => void) | undefined;
    const pressEntered = new Promise<void>((resolve) => {
      onPressEntered = resolve;
    });
    let releasePress: (() => void) | undefined;
    let sendRaw: ((msg: unknown) => void) | undefined;
    const rawReplies = new Map<number, (msg: Record<string, unknown>) => void>();

    const code = sandbox.addRaw((port) => {
      sendRaw = (msg) => port.postMessage(JSON.stringify(msg));
      port.onmessage = (event) => {
        const msg = JSON.parse(event.data as string);
        if (msg.t === "reply") {
          rawReplies.get(msg.id)?.(msg);
          rawReplies.delete(msg.id);
          return;
        }
        if (msg.t !== "call") return;
        if (msg.m === "start") {
          sendRaw?.({
            t: "reply",
            id: msg.id,
            r: {
              ...EMPTY_REGISTERED,
              commands: [{ name: "hold", description: "Holds a press job" }],
              panels: [{ id: "p", title: "P" }],
            },
          });
        } else if (msg.m === "command") {
          capturedPressJob = msg.job;
          onPressEntered?.();
          releasePress = () => sendRaw?.({ t: "reply", id: msg.id, r: null });
        } else if (msg.m === "panel") {
          // While a press job is active, a concurrent panel (screen) job tries ui.saveFile with ITS OWN jobId.
          const screenJob = msg.job;
          rawReplies.set(99, (reply) => {
            sendRaw?.({
              t: "reply",
              id: msg.id,
              r: {
                type: "text",
                text: String(reply.e ? (reply.e as { code: string }).code : "ok"),
              },
            });
          });
          sendRaw?.({
            t: "call",
            id: 99,
            job: screenJob,
            m: "ui.saveFile",
            a: [{ name: "x.txt", text: "sneak" }],
          });
        }
      };
    });

    await install(engine, zip(code));
    const chatId = await tale(engine, "Mara");
    const holding = engine.request("addons.command", {
      addonId: "test.addon",
      name: "hold",
      args: "",
      chatId,
    });
    // Wait until press job is active in worker.
    await pressEntered;
    // Concurrent screen job cannot piggyback on the running press job!
    const panelRes = (await engine.request("addons.panel", {
      addonId: "test.addon",
      panelId: "p",
      chatId,
    })) as Extract<View, { type: "text" }>;
    expect(panelRes.text).toBe("PERMISSION_DENIED");

    // Finish the press job, then try reusing its finished jobId.
    releasePress?.();
    await holding;
    const afterFinish = await new Promise<Record<string, unknown>>((resolve) => {
      rawReplies.set(100, resolve);
      sendRaw?.({
        t: "call",
        id: 100,
        job: capturedPressJob,
        m: "ui.saveFile",
        a: [{ name: "x.txt", text: "late" }],
      });
    });
    expect((afterFinish.e as { code: string }).code).toBe("PERMISSION_DENIED");

    // Unknown jobId also has no job.
    const unknownJob = await new Promise<Record<string, unknown>>((resolve) => {
      rawReplies.set(101, resolve);
      sendRaw?.({
        t: "call",
        id: 101,
        job: "does-not-exist",
        m: "ui.saveFile",
        a: [{ name: "x.txt", text: "fake" }],
      });
    });
    expect((unknownJob.e as { code: string }).code).toBe("PERMISSION_DENIED");
  });

  it("delivers shared feed events with `by` and permission gating (own tool calls need no story.read)", async () => {
    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });
    const readerLog: { name: string; data: unknown }[] = [];
    const ownerLog: { name: string; data: unknown }[] = [];
    const quietLog: { name: string; data: unknown }[] = [];
    let replyEndedAfterAfterReply = false;
    let afterReplyRan = false;

    let onClosed: (() => void) | undefined;
    const closedDelivered = new Promise<void>((resolve) => {
      onClosed = resolve;
    });
    const reader = defineAddon({
      register(inn) {
        inn.change.afterReply(() => {
          afterReplyRan = true;
        });
        for (const name of [
          "story.opened",
          "story.closed",
          "message.added",
          "message.changed",
          "message.deleted",
          "reply.stage",
          "reply.ended",
          "tool.changed",
          "cast.changed",
          "library.changed",
          "screen.changed",
        ] as const) {
          inn.on(name, (data) => {
            if (name === "reply.ended" && afterReplyRan) replyEndedAfterAfterReply = true;
            readerLog.push({ name, data });
            if (name === "story.closed") onClosed?.();
          });
        }
      },
    });
    const owner = defineAddon({
      register(inn) {
        countTool(inn);
        inn.on("tool.changed", (data) => ownerLog.push({ name: "tool.changed", data }));
        inn.on("message.added", (data) => ownerLog.push({ name: "message.added", data }));
        inn.on("screen.changed", (data) => ownerLog.push({ name: "screen.changed", data }));
      },
    });
    const quiet = defineAddon({
      register(inn) {
        inn.on("tool.changed", (data) => quietLog.push({ name: "tool.changed", data }));
        inn.on("library.changed", (data) => quietLog.push({ name: "library.changed", data }));
      },
    });

    await install(
      engine,
      zip(sandbox.add(reader), { id: "a.reader", permissions: ["story.read", "library.read"] }),
    );
    await install(engine, zip(sandbox.add(owner), { id: "b.owner", tools: [counter] }));
    await install(engine, zip(sandbox.add(quiet), { id: "c.quiet" }));

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next({ tool: { name: "count", args: { by: 1 } } }, ["One."]);
    await say(engine, chatId, "Go");
    await engine.request("addons.notifyScreen", {
      size: "desktop",
      width: 1280,
      height: 800,
      touch: false,
    });
    await engine.request("chats.show", { id: null });
    await closedDelivered;

    expect(
      readerLog.some(
        (e) => e.name === "story.opened" && (e.data as { by: { kind: string } }).by.kind === "user",
      ),
    ).toBe(true);
    expect(readerLog.some((e) => e.name === "story.closed")).toBe(true);
    expect(
      readerLog.some(
        (e) =>
          e.name === "message.added" && (e.data as { by: { kind: string } }).by.kind === "user",
      ),
    ).toBe(true);
    expect(
      readerLog.some(
        (e) => e.name === "message.added" && (e.data as { by: { kind: string } }).by.kind === "ai",
      ),
    ).toBe(true);
    expect(
      readerLog.some(
        (e) => e.name === "tool.changed" && (e.data as { by: { kind: string } }).by.kind === "ai",
      ),
    ).toBe(true);
    expect(replyEndedAfterAfterReply).toBe(true);

    // Owner (no story.read) STILL gets its own tool.changed & screen.changed, but NOT message.added!
    expect(ownerLog.some((e) => e.name === "tool.changed")).toBe(true);
    expect(ownerLog.some((e) => e.name === "screen.changed")).toBe(true);
    expect(ownerLog.some((e) => e.name === "message.added")).toBe(false);

    // Quiet (no story.read, no library.read) gets neither another addon's tool.changed nor library.changed.
    expect(quietLog).toEqual([]);
  });

  it("supports multiple frames per addon and frames.post / frames.onMessage with copy info", async () => {
    const received: { frame: string; data: JsonValue; copy: string; messageId: string | null }[] =
      [];
    const multi = defineAddon({
      register(inn) {
        inn.frames.onMessage("dice", (data, from) => {
          received.push({ frame: "dice", data, copy: from.copy, messageId: from.messageId });
          inn.frames.post("dice", { echo: data }, from.copy);
        });
      },
    });
    const { engine, events } = await withAddon(
      multi,
      {
        frames: [
          { id: "dice", file: "dice.js", wasm: true },
          { id: "sheet", file: "sheet.js", css: "sheet.css" },
        ],
      },
      {
        "dice.js": "export default () => {};",
        "sheet.js": "export default () => {};",
        "sheet.css": "body { color: red; }",
      },
    );

    const diceFrame = await engine.request("addons.frame", {
      addonId: "test.addon",
      frameId: "dice",
    });
    const sheetFrame = await engine.request("addons.frame", {
      addonId: "test.addon",
      frameId: "sheet",
    });
    expect(diceFrame.wasm).toBe(true);
    expect(sheetFrame.wasm).toBe(false);
    expect(sheetFrame.css).toBe("body { color: red; }");

    const echoed = new Promise<void>((resolve) => {
      engine.on("addon", (e) => {
        if (e.kind === "frameMessage" && e.copy === "copy-42") resolve();
      });
    });
    await engine.request("addons.frameMessage", {
      addonId: "test.addon",
      frameId: "dice",
      copy: "copy-42",
      messageId: "msg-9",
      data: { roll: 6 },
    });
    await echoed;
    expect(received).toEqual([
      { frame: "dice", data: { roll: 6 }, copy: "copy-42", messageId: "msg-9" },
    ]);
    expect(
      events.some(
        (e) =>
          e.name === "addon" &&
          (e.data as { kind: string }).kind === "frameMessage" &&
          (e.data as { copy?: string }).copy === "copy-42",
      ),
    ).toBe(true);
  });

  it("handles requires: transitive install, keep installed, update outdated, cycles, pause/resume, optional", async () => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });

    const makePkg = async (
      id: string,
      version: string,
      requires: { id: string; version: string; optional?: boolean }[] = [],
      def: AddonDefinition = defineAddon({ register() {} }),
    ) => {
      const file = zip(sandbox.add(def), { id, name: `Name ${id}`, version, requires });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      return { file, sha256, listed: { id, version } };
    };

    const pkgC = await makePkg("dep.c", "1.2.0");
    const pkgB = await makePkg("dep.b", "1.0.0", [{ id: "dep.c", version: "^1.0.0" }]);
    const pkgA = await makePkg("dep.a", "1.0.0", [
      { id: "dep.b", version: "^1.0.0" },
      { id: "dep.opt", version: "^1.0.0", optional: true },
    ]);

    const catalog = new Map([
      ["dep.c", pkgC],
      ["dep.b", pkgB],
    ]);
    const resolve: DependencyResolver = async (id) => catalog.get(id) ?? null;

    // 1. Missing required dependency fails and installs NOTHING (all-or-none).
    const brokenResolver: DependencyResolver = async (id) => (id === "dep.b" ? pkgB : null);
    await expect(
      engine.request("addons.inspect", { file: pkgA.file, resolve: brokenResolver }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await engine.request("addons.list")).toHaveLength(0);

    // 2. Transitive install installs C, B, A together; optional dep.opt is reported missing without failing.
    const inspected = await engine.request("addons.inspect", { file: pkgA.file, resolve });
    expect(inspected.extras.map((e) => e.manifest.id)).toEqual(["dep.c", "dep.b"]);
    expect(inspected.optionalMissing).toEqual([{ id: "dep.opt", version: "^1.0.0" }]);
    await engine.request("addons.install", { id: inspected.id });
    const list1 = await engine.request("addons.list");
    expect(list1.map((a) => `${a.id}:${a.status}`).sort()).toEqual([
      "dep.a:running",
      "dep.b:running",
      "dep.c:running",
    ]);

    // 3. Turning off dep.c pauses BOTH dep.b and dep.a; turning dep.c back on resumes them.
    expect(
      (await engine.request("addons.dependents", { id: "dep.c" })).map((d) => d.id).sort(),
    ).toEqual(["dep.a", "dep.b"]);
    await engine.request("addons.setEnabled", { id: "dep.c", isEnabled: false });
    const listPaused = await engine.request("addons.list");
    expect(listPaused.find((a) => a.id === "dep.b")?.status).toBe("paused");
    expect(listPaused.find((a) => a.id === "dep.a")?.status).toBe("paused");
    await engine.request("addons.setEnabled", { id: "dep.c", isEnabled: true });
    const listResumed = await engine.request("addons.list");
    expect(listResumed.find((a) => a.id === "dep.b")?.status).toBe("running");
    expect(listResumed.find((a) => a.id === "dep.a")?.status).toBe("running");

    // 4. Installing another addon that needs already-installed dep.c keeps dep.c's limits untouched!
    await engine.request("addons.setLimits", { id: "dep.c", limits: { callsPerHour: 123 } });
    const pkgD = await makePkg("dep.d", "1.0.0", [{ id: "dep.c", version: "^1.0.0" }]);
    const seenD = await engine.request("addons.inspect", { file: pkgD.file, resolve });
    expect(seenD.extras).toHaveLength(0);
    expect(seenD.kept.map((k) => k.id)).toEqual(["dep.c"]);
    await engine.request("addons.install", { id: seenD.id });
    expect(
      (await engine.request("addons.list")).find((a) => a.id === "dep.c")?.limits?.callsPerHour,
    ).toBe(123);

    // 5. Installing an addon requiring a newer dep.c updates dep.c first!
    const pkgC2 = await makePkg("dep.c", "2.0.0");
    const pkgE = await makePkg("dep.e", "1.0.0", [{ id: "dep.c", version: "^2.0.0" }]);
    const seenE = await engine.request("addons.inspect", {
      file: pkgE.file,
      resolve: async (id) => (id === "dep.c" ? pkgC2 : null),
    });
    expect(seenE.extras.map((e) => `${e.manifest.id}@${e.manifest.version}`)).toEqual([
      "dep.c@2.0.0",
    ]);
    await engine.request("addons.install", { id: seenE.id });
    expect((await engine.request("addons.list")).find((a) => a.id === "dep.c")?.version).toBe(
      "2.0.0",
    );

    // 6. Cycles are refused naming the loop (both new cycle and cycle with installed addon).
    const cyc1 = await makePkg("cyc.one", "1.0.0", [{ id: "cyc.two", version: "^1.0.0" }]);
    const cyc2 = await makePkg("cyc.two", "1.0.0", [{ id: "cyc.one", version: "^1.0.0" }]);
    await expect(
      engine.request("addons.inspect", {
        file: cyc1.file,
        resolve: async (id) => (id === "cyc.two" ? cyc2 : null),
      }),
    ).rejects.toMatchObject({
      code: "INVALID_FILE",
      message: expect.stringMatching(/cyc\.one.*cyc\.two.*cyc\.one/),
    });
  });
});

describe("addon data", () => {
  it("keeps settings, secrets and stored values apart, and removes them with the addon", async () => {
    const codes: unknown[] = [];
    const saver = defineAddon({
      register(inn) {
        inn.settings.define([
          { kind: "number", name: "size", label: "Size", value: 4 },
          { kind: "secret", name: "key", label: "Key", host: "api.example.com" },
          { kind: "server", name: "home", label: "Server" },
        ]);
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

    await install(engine, file, { keepData: true });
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
    await install(engine, zip(sandbox.add(addon(false)), { stateVersion: 2 }), { keepData: true });
    expect(await run()).toBe("STATE_TOO_OLD");
    await install(engine, zip(sandbox.add(addon(true)), { stateVersion: 2 }), { keepData: true });
    expect(await run()).toBe('"old" from 1');
  });

  it("asks the user before keeping a new preset when library.write isn't granted", async () => {
    const preset = {
      schemaVersion: "lazyinn-preset/v1" as const,
      id: "cozy-preset",
      name: "Cozy",
      sections: [],
      blocks: [],
      order: ["@history" as const],
    };
    const maker = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "make",
          description: "Makes a preset",
          execute: async () => ({
            text: await inn.library.presets.save(preset).then(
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
    expect((await engine.request("presets.list")).some((p) => p.name === "Cozy")).toBe(true);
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

  it("holds spending limits against many requests at once, replies, and a restart", async () => {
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
            await note(inn.chat.reply());
            await note(inn.chat.reply());
            return undefined;
          },
        });
      },
    });
    const { engine, ai } = await withAddon(spender, { permissions: ["ai", "chat.control"] });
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
    // First reply starts, second gets BUSY while the first is running.
    expect(codes).toEqual(["ok", "BUSY"]);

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
    const code = sandbox.addRaw((port) => {
      speak = (message) => port.postMessage(JSON.stringify(message));
      port.onmessage = (event) => {
        const { id, m } = JSON.parse(event.data as string);
        if (m === "start") {
          speak?.({ t: "reply", id, r: { ...EMPTY_REGISTERED, inject: true } });
        }
      };
    });
    await install(engine, zip(code, { permissions: ["prompt"] }));
    const asked = new Promise<string>((resolve) => {
      engine.on("addon", (event) => event.kind === "keep" && resolve(event.askId));
    });
    const preset = {
      schemaVersion: "lazyinn-preset/v1",
      id: "town",
      name: "Town",
      sections: [],
      blocks: [],
      order: ["@history"],
    };
    speak?.({ t: "call", id: 1, m: "library.presets.save", a: [preset, {}] });
    const askId = await asked;
    speak?.({ t: "nonsense" });
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.answer", { askId, yes: true });
    expect(await say(engine, chatId, "Hi")).toMatchObject({ status: "complete" });
    expect((await engine.request("presets.list")).some((p) => p.name === "Town")).toBe(false);
  }, 10_000);

  it("trusts neither the source nor the servers a backup names", async () => {
    const helper = defineAddon({
      register(inn) {
        inn.settings.define([{ kind: "server", name: "home", label: "Server" }]);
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

describe("step 1 review fixes", () => {
  const runCmd = (engine: Engine, name: string, chatId: string, addonId = "test.addon") =>
    engine.request("addons.command", { addonId, name, args: "", chatId });

  it("holds per-press AI limit when the addon wraps ai.ask in its own helpers", async () => {
    const codes: string[] = [];
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          const a = async (p: string) => inn.ai.ask({ prompt: p });
          const b = async (p: string) => {
            const r = await a(p);
            return r;
          };
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              for (let i = 0; i < 6; i += 1) {
                codes.push(
                  await b("hi").then(
                    () => "ok",
                    (e: { code: string }) => e.code,
                  ),
                );
              }
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerTurn: 2 } });
    await runCmd(engine, "go", await tale(engine, "Mara"));
    expect(codes).toEqual(["ok", "ok", "LIMIT", "LIMIT", "LIMIT", "LIMIT"]);
  });

  it("allows saveFile right after a press even after awaiting non-app work", async () => {
    let code = "none";
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              await crypto.subtle.digest("SHA-256", new Uint8Array(4));
              code = await inn.ui.saveFile({ name: "a.txt", text: "hi" }).then(
                () => "ok",
                (e: { code: string; message: string }) => `${e.code} ${e.message}`,
              );
              return undefined;
            },
          });
        },
      }),
    );
    await runCmd(engine, "go", await tale(engine, "Mara"));
    expect(code).not.toContain("PERMISSION_DENIED");
  });

  it("stops AI work an addon started through its own helper when skipAddons is called", async () => {
    let outcome = "running";
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          const a = async (p: string) => inn.ai.ask({ prompt: p });
          const b = async (p: string) => {
            const r = await a(p);
            return r;
          };
          inn.change.afterReply(async () => {
            await b("first");
            outcome = "second";
            await b("second").then(
              () => {
                outcome = "answered";
              },
              () => {
                outcome = "stopped";
              },
            );
          });
        },
      }),
      { permissions: ["ai", "story.read"] },
    );
    const chatId = await tale(engine, "Mara");
    ai.next(["Reply."], ["First."], { text: ["Slow", " answer"], hold: true });
    const done = say(engine, chatId, "go");
    await expect.poll(() => ai.requests.length, { timeout: 5000 }).toBe(3);
    await engine.request("turn.skipAddons", { chatId });
    await done;
    await expect.poll(() => outcome, { timeout: 4000 }).not.toBe("second");
    expect(outcome).toBe("stopped");
  });

  it("keeps a page-only addon out of stories (feed, prompt, tools, commands)", async () => {
    const seen: string[] = [];
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.on("message.added", () => seen.push("event"));
          inn.tools.add({
            name: "t",
            parameters: { type: "object", properties: {} },
            execute: () => ({ text: "x" }),
          });
          inn.prompt.inject(() => {
            seen.push("inject");
            return [];
          });
        },
      }),
      {
        worksIn: ["page"],
        permissions: ["story.read", "prompt"],
        tools: [{ name: "t", label: "t", description: "t" }],
      },
    );
    const chatId = await tale(engine, "Mara");
    await say(engine, chatId, "one");
    expect({ seen, toolOffered: JSON.stringify(ai.requests.at(-1)).includes('"tools"') }).toEqual({
      seen: [],
      toolOffered: false,
    });
  });

  it("does not let a needed addon from another source take over old data or secrets", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, { sandbox });
    let got: unknown = "unset";
    const v1 = sandbox.add(
      defineAddon({
        async register(inn) {
          await inn.state.kv.set("private", "from the file version");
        },
      }),
    );
    const v2 = sandbox.add(
      defineAddon({
        async register(inn) {
          got = await inn.state.kv.get("private");
        },
      }),
    );
    const main = sandbox.add(defineAddon({ register() {} }));
    const a = await engine.request("addons.inspect", {
      file: zip(v1, { id: "dep.one", permissions: ["network"], hosts: ["example.com"] }),
    });
    await engine.request("addons.install", { id: a.id });
    await platform.addonSecrets.set("dep.one", "key", "s3cret", "example.com");
    const dep = zip(v2, {
      id: "dep.one",
      version: "2.0.0",
      permissions: ["network"],
      hosts: ["example.com"],
    });
    const sum = await sha256Hex(new Uint8Array(await dep.arrayBuffer()));
    const b = await engine.request("addons.inspect", {
      file: zip(main, { id: "main.one", requires: [{ id: "dep.one", version: "^2.0.0" }] }),
      resolve: async () => ({
        file: dep,
        origin: { kind: "registry", address: "https://r" },
        sha256: sum,
        listed: { id: "dep.one", version: "2.0.0" },
      }),
    });
    await engine.request("addons.install", { id: b.id });
    expect({ data: got, secrets: (await platform.addonSecrets.list("dep.one")).length }).toEqual({
      data: undefined,
      secrets: 0,
    });
  });

  it("blocks an addon switched off in a story from reading it or its lorebooks", async () => {
    let page: unknown = "unset";
    let books: unknown = "unset";
    let trigger = () => {};
    const { engine, platform } = await withAddon(
      defineAddon({
        register(inn) {
          trigger = () => {
            void inn.chat.page().then(
              (p) => {
                page = p;
              },
              (e: { code: string }) => {
                page = e.code;
              },
            );
            void inn.library.lorebooks.forStory(chatId).then(
              (b) => {
                books = b;
              },
              (e: { code: string }) => {
                books = e.code;
              },
            );
          };
        },
      }),
      { permissions: ["story.read", "library.read"] },
    );
    const chatId = await tale(engine, "Mara");
    await platform.db.batch("main", [
      {
        sql: "INSERT INTO chat_addons (chatId, addonId, isEnabled, updatedAt) VALUES (?, 'test.addon', 0, 1)",
        params: [chatId],
      },
    ]);
    await engine.request("chats.show", { id: chatId });
    trigger();
    await expect.poll(() => page).not.toBe("unset");
    await expect.poll(() => books).not.toBe("unset");
    expect(page).toBe("NOT_FOUND");
    expect(books).toBe("NOT_FOUND");
  });

  it("chat.page returns { messages, hasMore } matching the contract", async () => {
    let page: Record<string, unknown> = {};
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              page = (await inn.chat.page({ count: 1 })) as unknown as Record<string, unknown>;
              return undefined;
            },
          });
        },
      }),
      { permissions: ["story.read"] },
    );
    const chatId = await tale(engine, "Mara");
    await say(engine, chatId, "one");
    await engine.request("chats.show", { id: chatId });
    await runCmd(engine, "go", chatId);
    expect(Object.keys(page).sort()).toEqual(["hasMore", "messages"]);
  });

  it("stops a running dependent immediately when an update makes its dependency unfit", async () => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    let ran = 0;
    const dep = sandbox.add(defineAddon({ register() {} }));
    const main = sandbox.add(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: () => {
              ran += 1;
              return undefined;
            },
          });
        },
      }),
    );
    for (const file of [
      zip(dep, { id: "dep.one" }),
      zip(main, { id: "main.one", requires: [{ id: "dep.one", version: "^1.0.0" }] }),
      zip(dep, { id: "dep.one", version: "2.0.0" }),
    ]) {
      const x = await engine.request("addons.inspect", { file });
      await engine.request("addons.install", { id: x.id });
    }
    const status = (await engine.request("addons.list")).find((a) => a.id === "main.one")?.status;
    await runCmd(engine, "go", await tale(engine, "Mara"), "main.one").catch(() => undefined);
    expect({ status, ran }).toEqual({ status: "paused", ran: 0 });
  });

  it("emits message.deleted on undo and names the addon on library.changed", async () => {
    const log: string[] = [];
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          for (const n of [
            "message.added",
            "message.changed",
            "message.deleted",
            "reply.ended",
            "library.changed",
            "message.versionChosen",
            "composer.changed",
          ] as const) {
            inn.on(n, (e) => log.push(`${n}:${e.by.kind}`));
          }
          inn.commands.add({
            name: "book",
            description: "x",
            execute: async () => {
              await inn.library.lorebooks.save({
                name: "B",
                description: "",
                isGlobal: false,
                isEnabled: true,
                scanDepth: null,
                tokenBudget: null,
                recursiveScanning: false,
                entries: [],
              });
              return undefined;
            },
          });
        },
      }),
      { permissions: ["story.read", "library.read", "library.write"] },
    );
    const chatId = await tale(engine, "Mara");
    await say(engine, chatId, "one");
    log.length = 0;
    const msgs = (await engine.request("messages.page", { chatId })).messages;
    const d = ended(engine, chatId);
    await engine.request("turn.regenerate", { chatId, messageId: msgs.at(-1)?.id ?? "" });
    await d;
    log.length = 0;
    await engine.request("turn.undo", { chatId });
    await expect.poll(() => log.includes("message.deleted:user")).toBe(true);
    log.length = 0;
    await runCmd(engine, "book", chatId);
    await expect
      .poll(() => log.filter((x) => x.startsWith("library")))
      .toEqual(["library.changed:addon"]);
  });

  it("keeps a tool's own name in events and saved calls when two addons share a name", async () => {
    const sandbox = testSandbox();
    const s = await connected(undefined, { sandbox });
    const names: string[] = [];
    const def = defineAddon({
      register(inn) {
        inn.on("tool.changed", (e) => {
          if (e.call.addonId === inn.addonId) names.push(`${inn.addonId}:${e.call.tool}`);
        });
        inn.tools.add({
          name: "roll",
          parameters: { type: "object", properties: {} },
          execute: () => ({ text: "1" }),
        });
      },
    });
    for (const id of ["a.one", "b.two"]) {
      const x = await s.engine.request("addons.inspect", {
        file: zip(sandbox.add(def), {
          id,
          name: id,
          tools: [{ name: "roll", label: "Roll", description: "Rolls" }],
        }),
      });
      await s.engine.request("addons.install", { id: x.id });
    }
    const chatId = await tale(s.engine, "Mara");
    s.ai.next({ tool: { name: "b_two_roll", args: {} } }, ["Done."]);
    await say(s.engine, chatId, "go");
    await expect.poll(() => names.length).toBeGreaterThan(0);
    expect(names.every((n) => n.endsWith(":roll"))).toBe(true);
    const reply = (await s.engine.request("chats.open", { id: chatId })).messages.at(-1);
    const part = reply?.parts.find((p) => p.type === "tool_call");
    expect(part?.type === "tool_call" ? part.tool : "").toBe("roll");
  });

  it("loads info.message for parts on messages older than 200 turns", async () => {
    const infos: boolean[] = [];
    const { engine, addon } = await withAddon(
      defineAddon({
        register(inn) {
          inn.draw.part("message.footer", {
            how: "after",
            render: (_s, info) => {
              infos.push(Boolean(info.message));
              return null;
            },
          });
        },
      }),
      { permissions: ["story.read"] },
    );
    const chatId = await tale(engine, "Mara");
    const first = (await engine.request("messages.page", { chatId })).messages[0]?.id ?? "";
    for (let i = 0; i < 205; i += 1) {
      await engine.request("turn.send", { chatId, text: `m${i}`, noReply: true });
    }
    await engine.request("addons.part", {
      addonId: "test.addon",
      partId: addon?.parts[0]?.id ?? "",
      chatId,
      messageId: first,
    });
    expect(infos).toEqual([true]);
  });

  it("restores a version 2 backup with rows in every new table", async () => {
    const { engine, platform } = await setup(undefined, undefined, { sandbox: testSandbox() });
    const chatId = await tale(engine, "Mara");
    const mid = (await engine.request("messages.page", { chatId })).messages[0]?.id ?? "";
    const preset = String(
      (await platform.db.query("main", "SELECT id FROM presets LIMIT 1"))[0]?.id ?? "",
    );
    await platform.db.batch("main", [
      {
        sql: "INSERT INTO message_originals (messageId, chatId, partsJson, createdAt) VALUES (?, ?, '[]', 1)",
        params: [mid, chatId],
      },
      {
        sql: "INSERT INTO chat_addons (chatId, addonId, updatedAt) VALUES (?, 'x', 1)",
        params: [chatId],
      },
      {
        sql: "INSERT INTO preset_addons (presetId, addonId, updatedAt) VALUES (?, 'x', 1)",
        params: [preset],
      },
    ]);
    const made = await engine.request("backup.create", undefined);
    const seen = await engine.request("backup.inspect", { file: made.content });
    await engine.request("backup.restore", { id: seen.id });
    for (const table of ["message_originals", "chat_addons", "preset_addons"]) {
      expect(
        (await platform.db.query("main", `SELECT count(*) AS n FROM ${table}`))[0]?.n,
        table,
      ).toBe(1);
    }
  });

  it("refuses chat.memory.setStart with BUSY while a reply is streaming", async () => {
    let code = "unset";
    let trigger = () => {};
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          trigger = () => {
            void inn.chat.memory.setStart(null).then(
              () => {
                code = "ok";
              },
              (e: { code: string }) => {
                code = e.code;
              },
            );
          };
        },
      }),
      { permissions: ["prompt"] },
    );
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next({ text: ["Half", " way"], hold: true });
    const done = say(engine, chatId, "go");
    await expect.poll(() => ai.requests.length).toBe(1);
    trigger();
    await expect.poll(() => code).not.toBe("unset");
    await engine.request("turn.stop", { chatId });
    await done;
    expect(code).toBe("BUSY");
  });

  it("cancelAnimationFrame inside a running batch skips later callbacks in the same tick", () => {
    const rafLine = FRAME_SCRIPT.split("\n")[0] as string;
    const queued: ((t: number) => void)[] = [];
    const fakeWin: Record<string, unknown> = {
      requestAnimationFrame: (fn: (t: number) => void) => {
        queued.push(fn);
        return queued.length;
      },
      cancelAnimationFrame: () => {},
    };
    const init = new Function("window", "requestAnimationFrame", "reportError", rafLine);
    init(fakeWin, fakeWin.requestAnimationFrame, () => {});
    const raf = fakeWin.requestAnimationFrame as (fn: (t: number) => void) => number;
    const caf = fakeWin.cancelAnimationFrame as (id: number) => void;
    const ran: string[] = [];
    let secondId = 0;
    raf(() => {
      ran.push("first");
      caf(secondId);
    });
    secondId = raf(() => {
      ran.push("second");
    });
    raf(() => {
      ran.push("third");
    });
    queued.shift()?.(16.7);
    expect(ran).toEqual(["first", "third"]);
  });

  it("catches an error in one event listener without killing the addon or skipping sibling listeners", async () => {
    const seen: string[] = [];
    const { engine, notices } = await withAddon(
      defineAddon({
        register(inn) {
          inn.on("screen.changed", () => {
            throw new Error("boom in listener");
          });
          inn.on("screen.changed", (s) => {
            seen.push(s.size);
          });
        },
      }),
    );
    for (let i = 0; i < 4; i += 1) {
      await engine.request("addons.notifyScreen", {
        size: "desktop",
        width: 1200,
        height: 800,
        touch: false,
      });
    }
    await expect.poll(() => seen.length).toBe(4);
    expect((await engine.request("addons.list"))[0]?.status).toBe("running");
    expect(notices()).toEqual([]);
  });
});

describe("step 2: tools, windows, story.run and shared", () => {
  const TINY_PNG = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);

  it("story.run updates state outside handlers, rejects without open story, and rejects with BUSY during a reply", async () => {
    let runNoStory = "";
    let runBusy = "";
    let runOk = 0;
    let trigger!: () => Promise<void>;
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.on("reply.ended", () => {
            void inn.story.run((story) => {
              const prev = story.state.get<{ turns: number }>()?.turns ?? 0;
              story.state.set({ turns: prev + 1 });
              runOk = prev + 1;
            });
          });
          trigger = async () => {
            try {
              await inn.story.run(() => "ok");
            } catch (e) {
              const code = (e as { code?: string }).code ?? "ERR";
              if (!runNoStory) runNoStory = code;
              else runBusy = code;
            }
          };
          inn.draw.part("chat.belowHeader", {
            how: "after",
            render: (story) => ({
              type: "text",
              text: `turns:${story.state.get<{ turns: number }>()?.turns ?? 0}`,
            }),
          });
        },
      }),
      { permissions: ["story.read"] },
    );

    await trigger();
    expect(runNoStory).toBe("NOT_FOUND");

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next({ text: ["First reply."] });
    await say(engine, chatId, "hi");
    await expect.poll(() => runOk).toBe(1);

    const list = await engine.request("addons.list");
    const partId = list[0]?.parts[0]?.id as string;
    const view = await engine.request("addons.part", { addonId: "test.addon", partId, chatId });
    expect(view).toEqual({ type: "text", text: "turns:1" });

    ai.next({ text: ["Half", " way"], hold: true });
    const done = say(engine, chatId, "go");
    await expect.poll(() => ai.requests.length).toBe(2);
    await trigger();
    expect(runBusy).toBe("BUSY");
    await engine.request("turn.stop", { chatId });
    await done;
  });

  it("shared values follow undo/swipes, enforce requires and owner allowChanges, and support offer/call", async () => {
    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });
    const sharedEvents: { addonId: string; name: string; by: string }[] = [];

    const trackerDef = defineAddon({
      register(inn) {
        inn.on("shared.changed", (e) => {
          sharedEvents.push({
            addonId: e.addonId,
            name: e.name,
            by: e.by.kind === "addon" ? e.by.addonId : e.by.kind,
          });
        });
        inn.shared.allowChanges("hp", (wanted) =>
          typeof wanted === "number" ? Math.max(0, Math.min(20, wanted)) : undefined,
        );
        inn.shared.offer("double", (input) => (typeof input === "number" ? input * 2 : 0));
        inn.commands.add({
          name: "init",
          description: "Init HP",
          execute: (_args, story) => {
            story.state.set({ label: "Hero" });
            inn.shared.set("hp", 10, story);
            inn.shared.set("globalKey", "hello");
            return { text: "HP set to 10" };
          },
        });
      },
    });
    const trapDef = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "trap",
          description: "Spring trap",
          execute: async (args, story) => {
            if (args === "global") {
              const g = await inn.shared.get("test.tracker", "globalKey");
              const doubled = await inn.shared.call("test.tracker", "double", 7);
              return { text: `${String(g)}:${String(doubled)}` };
            }
            if (args === "opt") {
              const missing = await inn.shared.get("test.missing", "x");
              let callErr = "";
              try {
                await inn.shared.call("test.missing", "fn");
              } catch (e) {
                callErr = (e as { code?: string }).code ?? "ERR";
              }
              return { text: `${String(missing)}:${callErr}` };
            }
            if (args === "bad") {
              try {
                await inn.shared.change("test.tracker", "hp", "not-a-number", story);
                return { text: "unexpected" };
              } catch (e) {
                return { text: `err:${(e as { code?: string }).code}` };
              }
            }
            const hp = (await inn.shared.get("test.tracker", "hp", story)) as number;
            const kept = await inn.shared.change("test.tracker", "hp", hp - 15, story);
            return { text: `clamped:${String(kept)}` };
          },
        });
      },
    });
    const outsiderDef = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "snoop",
          description: "Snoop without requires",
          execute: async () => {
            try {
              await inn.shared.get("test.tracker", "globalKey");
              return { text: "allowed" };
            } catch (e) {
              return { text: `blocked:${(e as { code?: string }).code}` };
            }
          },
        });
      },
    });

    const installRaw = async (def: AddonDefinition, m: Record<string, unknown>) => {
      const code = sandbox.add(def);
      await install(engine, zip(code, m));
    };

    await installRaw(trackerDef, { id: "test.tracker", name: "Tracker" });
    await installRaw(trapDef, {
      id: "test.trap",
      name: "Trap",
      requires: [
        { id: "test.tracker", version: "^1.0.0" },
        { id: "test.missing", version: "^1.0.0", optional: true },
      ],
    });
    await installRaw(outsiderDef, { id: "test.outsider", name: "Outsider" });

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    // Initialize shared hp=10 and globalKey="hello"
    await engine.request("addons.command", {
      addonId: "test.tracker",
      name: "init",
      args: "",
      chatId,
    });

    const lastText = async () => {
      const opened = await engine.request("chats.open", { id: chatId });
      const msg = opened.messages.at(-1);
      return msg?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("") ?? "";
    };

    // Global get + offer/call
    await engine.request("addons.command", {
      addonId: "test.trap",
      name: "trap",
      args: "global",
      chatId,
    });
    expect(await lastText()).toContain("hello:14");

    // Optional missing dependency: get -> undefined, call -> NOT_FOUND
    await engine.request("addons.command", {
      addonId: "test.trap",
      name: "trap",
      args: "opt",
      chatId,
    });
    expect(await lastText()).toContain("undefined:NOT_FOUND");

    // Addon not in requires -> PERMISSION_DENIED
    await engine.request("addons.command", {
      addonId: "test.outsider",
      name: "snoop",
      args: "",
      chatId,
    });
    expect(await lastText()).toContain("blocked:PERMISSION_DENIED");

    // Owner refuses invalid value -> PERMISSION_DENIED
    await engine.request("addons.command", {
      addonId: "test.trap",
      name: "trap",
      args: "bad",
      chatId,
    });
    expect(await lastText()).toContain("err:PERMISSION_DENIED");

    // Advance story with a turn, then clamp HP to 0 via shared.change, then undo and confirm HP rolls back!
    ai.next({ text: ["A quiet corridor."] });
    await say(engine, chatId, "walk forward");
    await engine.request("addons.command", {
      addonId: "test.trap",
      name: "trap",
      args: "",
      chatId,
    });
    expect(await lastText()).toContain("clamped:0");
    await expect
      .poll(() =>
        sharedEvents.some(
          (e) => e.addonId === "test.tracker" && e.name === "hp" && e.by === "test.trap",
        ),
      )
      .toBe(true);

    // Undo rolls back both the trap command message and the turn; shared hp rolls back to 10!
    await engine.request("turn.undo", { chatId });
    await engine.request("addons.command", {
      addonId: "test.trap",
      name: "trap",
      args: "",
      chatId,
    });
    expect(await lastText()).toContain("clamped:0");
  });

  it("dice flow: hidden tool opens window, closing gives undefined fallback, and undo rolls back hidden call state", async () => {
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.ui.panel({
            id: "dice-table",
            title: "Dice",
            render: (_story, data) => ({
              type: "button",
              label: `Roll ${String((data as { notation?: string })?.notation ?? "")}`,
              onPress: { action: "roll" },
            }),
            onAction: (action, story) => {
              if (action.action === "roll") {
                const count = (story?.state.get<{ clicks?: number }>()?.clicks ?? 0) + 1;
                story?.state.set({ clicks: count });
                inn.ui.close("dice-table", [4, 6]);
              }
            },
          });
          inn.tools.add({
            name: "roll_dice",
            display: "hidden",
            parameters: {
              type: "object",
              properties: { notation: { type: "string" } },
              required: ["notation"],
            },
            async execute(args, story) {
              const notation = String(args.notation ?? "2d6");
              const faces = (await inn.ui.open("dice-table", { notation }, { as: "floating" })) ?? [
                1, 1,
              ];
              const prev = story.state.get<{ clicks?: number }>();
              story.state.set({ last: faces, clicks: prev?.clicks ?? 0 });
              return { text: `${notation} rolled ${JSON.stringify(faces)}`, data: faces };
            },
          });
          inn.draw.part("message.footer", {
            how: "after",
            render: (story) => {
              const st = story.state.get<{ last?: number[]; clicks?: number }>();
              return st?.last
                ? {
                    type: "badge",
                    text: `${st.last.join("+")}:${String(st.clicks ?? 0)}`,
                  }
                : null;
            },
          });
        },
      }),
      {
        tools: [{ name: "roll_dice", label: "Roll dice", description: "Roll dice" }],
      },
    );
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    // 1. Press inside open window mutates waiting job's live state and resolves with [4, 6]
    ai.next({ tool: { name: "roll_dice", args: { notation: "2d6" } } });
    ai.next({ text: ["You rolled 4 and 6!"] });
    const turn1 = say(engine, chatId, "roll");
    await expect.poll(async () => (await engine.request("addons.windows")).length).toBe(1);
    await engine.request("addons.panelAction", {
      addonId: "test.addon",
      panelId: "dice-table",
      chatId,
      action: { action: "roll", inputs: {} },
    });
    await turn1;

    const page = await engine.request("chats.open", { id: chatId });
    const reply1 = must(page.messages.at(-1));
    const toolPart = reply1.parts.find((p) => p.type === "tool_call");
    expect(toolPart?.type === "tool_call" && toolPart.isHidden).toBe(true);
    const partId = (await engine.request("addons.list"))[0]?.parts[0]?.id as string;
    const badge1 = await engine.request("addons.part", {
      addonId: "test.addon",
      partId,
      chatId,
      messageId: reply1.id,
    });
    expect(badge1).toEqual({ type: "badge", text: "4+6:1" });

    // 2. Closing window resolves with undefined -> tool uses [1, 1] fallback
    ai.next({ tool: { name: "roll_dice", args: { notation: "2d6" } } });
    ai.next({ text: ["Fallback roll!"] });
    const turn2 = say(engine, chatId, "roll again");
    await expect.poll(async () => (await engine.request("addons.windows")).length).toBe(1);
    await engine.request("addons.closeWindow", { addonId: "test.addon", id: "dice-table" });
    await turn2;

    const reply2 = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    const badge2 = await engine.request("addons.part", {
      addonId: "test.addon",
      partId,
      chatId,
      messageId: reply2.id,
    });
    expect(badge2).toEqual({ type: "badge", text: "1+1:1" });

    // 3. Undo after hidden call rolls back state to turn 1's [4, 6]
    await engine.request("turn.undo", { chatId });
    const leafAfterUndo = must(
      (await engine.request("chats.open", { id: chatId })).messages.at(-1),
    );
    const badgeAfterUndo = await engine.request("addons.part", {
      addonId: "test.addon",
      partId,
      chatId,
      messageId: leafAfterUndo.id,
    });
    expect(badgeAfterUndo).toEqual({ type: "badge", text: "4+6:1" });
  });

  it("stops the reply while a tool waits on ui.open, and lets two addons wait on windows at once", async () => {
    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });

    let stoppedResult: unknown = "unset";
    const installRaw = async (def: AddonDefinition, m: Record<string, unknown>) => {
      const code = sandbox.add(def);
      await install(engine, zip(code, m));
    };

    const answers: Record<string, unknown> = {};
    await installRaw(
      defineAddon({
        register(inn) {
          inn.ui.panel({ id: "winA", title: "Win A", render: () => ({ type: "text", text: "A" }) });
          inn.tools.add({
            name: "wait_a",
            parameters: { type: "object", properties: {} },
            async execute() {
              const res = await inn.ui.open("winA", null, { as: "popup" });
              stoppedResult = res;
              return { text: `got:${String(res)}` };
            },
          });
          inn.commands.add({
            name: "opena",
            description: "Open A",
            execute: async () => {
              answers.a = await inn.ui.open("winA", null, { as: "floating" });
              return { text: `A:${String(answers.a)}` };
            },
          });
        },
      }),
      {
        id: "test.wina",
        name: "WinA",
        tools: [{ name: "wait_a", label: "Wait A", description: "Waits" }],
      },
    );
    await installRaw(
      defineAddon({
        register(inn) {
          inn.ui.panel({ id: "winB", title: "Win B", render: () => ({ type: "text", text: "B" }) });
          inn.commands.add({
            name: "openb",
            description: "Open B",
            execute: async () => {
              answers.b = await inn.ui.open("winB", null, { as: "floating" });
              return { text: `B:${String(answers.b)}` };
            },
          });
        },
      }),
      { id: "test.winb", name: "WinB" },
    );

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    // Stopping reply while tool waits on ui.open closes the window and resolves with undefined
    ai.next({ tool: { name: "wait_a", args: {} } });
    const done = say(engine, chatId, "start");
    await expect.poll(async () => (await engine.request("addons.windows")).length).toBe(1);
    await engine.request("turn.stop", { chatId });
    await done;
    expect(await engine.request("addons.windows")).toHaveLength(0);
    expect(stoppedResult).toBeUndefined();

    // Two addons waiting on windows at the same time
    const pA = engine.request("addons.command", {
      addonId: "test.wina",
      name: "opena",
      args: "",
      chatId,
    });
    const pB = engine.request("addons.command", {
      addonId: "test.winb",
      name: "openb",
      args: "",
      chatId,
    });
    await expect.poll(async () => (await engine.request("addons.windows")).length).toBe(2);
    await engine.request("addons.closeWindow", {
      addonId: "test.winb",
      id: "winB",
      answer: "fromB",
    });
    await engine.request("addons.closeWindow", {
      addonId: "test.wina",
      id: "winA",
      answer: "fromA",
    });
    await Promise.all([pA, pB]);
    expect(answers).toEqual({ a: "fromA", b: "fromB" });
  });

  it("pictures + later: tool finishes later with progress and picture, and app close marks leftover running tool as failed", async () => {
    let finishPaint!: (ok: boolean) => void;
    let stateWriteAfterLater = "";
    const { engine, ai, platform, dir, sandbox } = await withAddon(
      defineAddon({
        register(inn) {
          inn.tools.add({
            name: "make_picture",
            parameters: {
              type: "object",
              properties: { scene: { type: "string" } },
              required: ["scene"],
            },
            display: {
              render: (call) => {
                const pic = call.result?.pictures?.[0];
                if (!pic)
                  return { type: "progress", text: "Painting", fraction: call.progress?.fraction };
                return {
                  type: "column",
                  children: [
                    { type: "picture", picture: pic, onPress: { action: "big" } },
                    { type: "button", label: "Use as background", onPress: { action: "bg" } },
                  ],
                };
              },
              onAction: (action, story, call) => {
                if (action.action === "bg") {
                  story.state.set({ bg: call.result?.pictures?.[0]?.hash ?? null });
                }
              },
            },
            execute(args, story, run) {
              const scene = String(args.scene ?? "forest");
              const later = new Promise<{
                text: string;
                pictures: { hash: string; alt?: string }[];
              }>((resolve, reject) => {
                finishPaint = (ok) => {
                  if (!ok) {
                    reject(new Error("paint failed"));
                    return;
                  }
                  try {
                    story.state.set({ illegal: true });
                  } catch (e) {
                    stateWriteAfterLater = (e as { code?: string }).code ?? "ERR";
                  }
                  run.report({ fraction: 0.5, text: "Half done" });
                  void inn.pictures.add(TINY_PNG, "image/png", scene).then((pic) => {
                    resolve({ text: `Painted: ${scene}`, pictures: [pic] });
                  }, reject);
                };
              });
              return { text: "Painting in background...", later };
            },
          });
        },
      }),
      {
        tools: [{ name: "make_picture", label: "Make picture", description: "Paints a scene" }],
      },
    );

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    // Turn 1: tool returns `later`; reply completes while tool is still `running`
    ai.next({ tool: { name: "make_picture", args: { scene: "moonlit inn" } } });
    ai.next({ text: ["I'll paint it while we talk."] });
    await say(engine, chatId, "paint the inn");

    const beforeFinish = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    const runningPart = beforeFinish.parts.find((p) => p.type === "tool_call");
    expect(runningPart?.type === "tool_call" && runningPart.status).toBe("running");

    // Finish the `later` promise
    finishPaint(true);
    await expect
      .poll(async () => {
        const msg = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
        const p = msg.parts.find((part) => part.type === "tool_call");
        return p?.type === "tool_call" ? p.status : null;
      })
      .toBe("done");

    expect(stateWriteAfterLater).toBe("PERMISSION_DENIED");
    const afterFinish = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    const donePart = afterFinish.parts.find((p) => p.type === "tool_call");
    expect(donePart?.type === "tool_call" && donePart.result?.text).toBe("Painted: moonlit inn");
    const picHash =
      donePart?.type === "tool_call" ? donePart.result?.pictures?.[0]?.hash : undefined;
    expect(picHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await platform.files.get(must(picHash))).not.toBeNull();

    // Custom display renders the picture + button, and toolAction runs on press
    const displayView = await engine.request("addons.toolDisplay", {
      addonId: "test.addon",
      toolName: "make_picture",
      call: {
        id: donePart?.type === "tool_call" ? donePart.id : "",
        addonId: "test.addon",
        tool: "make_picture",
        args: { scene: "moonlit inn" },
        status: "done",
        result: {
          text: "Painted: moonlit inn",
          pictures: [{ hash: must(picHash), alt: "moonlit inn" }],
        },
        isHidden: false,
      },
    });
    expect(displayView?.type).toBe("column");

    // Turn 2: start another `later` tool, then close & reopen the app while it's still `running`
    ai.next({ tool: { name: "make_picture", args: { scene: "unfinished" } } });
    ai.next({ text: ["Starting another painting."] });
    await say(engine, chatId, "paint another");
    const msgBeforeClose = must(
      (await engine.request("chats.open", { id: chatId })).messages.at(-1),
    );
    expect(
      msgBeforeClose.parts.find((p) => p.type === "tool_call")?.type === "tool_call" &&
        (msgBeforeClose.parts.find((p) => p.type === "tool_call") as { status: string }).status,
    ).toBe("running");

    await platform.close();
    const reopened = await setup(dir, ai, { sandbox });
    await expect
      .poll(async () => {
        const msg = must(
          (await reopened.engine.request("chats.open", { id: chatId })).messages.at(-1),
        );
        const p = msg.parts.find((part) => part.type === "tool_call");
        return p?.type === "tool_call" ? p.status : null;
      })
      .toBe("failed");
    const msgAfterReopen = must(
      (await reopened.engine.request("chats.open", { id: chatId })).messages.at(-1),
    );
    const failedPart = msgAfterReopen.parts.find((p) => p.type === "tool_call");
    expect(failedPart?.type === "tool_call" && failedPart.status).toBe("failed");
    expect(failedPart?.type === "tool_call" && failedPart.result?.text).toBe("The app was closed");
  });

  it("pictures.add rejects invalid magic bytes (such as SVG disguised as PNG)", async () => {
    let errCode = "";
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "badpic",
            description: "Try SVG",
            execute: async () => {
              const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
              try {
                await inn.pictures.add(svg, "image/png");
              } catch (e) {
                errCode = (e as { code?: string }).code ?? "ERR";
              }
              return { text: errCode };
            },
          });
        },
      }),
    );
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "badpic",
      args: "",
      chatId,
    });
    expect(errCode).toBe("VALIDATION_ERROR");
  });

  it("allowAutoOpen=false turns auto-opened window into a pending notice, and duplicate id resolves earlier wait with undefined", async () => {
    let firstAnswer: unknown = "unset";
    let secondAnswer: unknown = "unset";
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.ui.panel({ id: "pick", title: "Pick", render: () => ({ type: "text", text: "hi" }) });
          inn.tools.add({
            name: "ask_user",
            parameters: { type: "object", properties: {} },
            async execute() {
              const p1 = inn.ui.open("pick", { n: 1 }, { as: "popup" });
              const p2 = inn.ui.open("pick", { n: 2 }, { as: "popup" });
              firstAnswer = await p1;
              secondAnswer = await p2;
              return { text: `got ${String(secondAnswer)}` };
            },
          });
        },
      }),
      { tools: [{ name: "ask_user", label: "Ask", description: "Asks user" }] },
    );
    await engine.request("addons.setAllowAutoOpen", { addonId: "test.addon", allow: false });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    ai.next({ tool: { name: "ask_user", args: {} } });
    ai.next({ text: ["Done!"] });
    const done = say(engine, chatId, "ask me");
    await expect
      .poll(async () => {
        const wins = await engine.request("addons.windows");
        return wins.length === 1 && (wins[0]?.data as { n?: number })?.n === 2;
      })
      .toBe(true);
    const wins = await engine.request("addons.windows");
    expect(wins[0]?.pendingNotice).toBe(true);
    await engine.request("addons.acceptWindowNotice", { addonId: "test.addon", id: "pick" });
    expect((await engine.request("addons.windows"))[0]?.pendingNotice).toBe(false);
    await engine.request("addons.closeWindow", {
      addonId: "test.addon",
      id: "pick",
      answer: "yes",
    });
    await done;
    expect(firstAnswer).toBeUndefined();
    expect(secondAnswer).toBe("yes");
  });
});

describe("step 3: do and change", () => {
  it("supports every chat control in section 5", async () => {
    const log: Record<string, unknown> = {};
    const { engine, ai, events } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "doall",
            description: "Exercise chat controls",
            execute: async (_args, story) => {
              const cur = await inn.chat.current();
              const page = await inn.chat.page({ count: 10 });
              const firstMsg = must(page.messages[0]);
              const fetched = await inn.chat.message(firstMsg.id);
              const vers = await inn.chat.versions(firstMsg.id);

              await inn.chat.chooseVersion(firstMsg.id, 1);
              const pageAfterChoose = await inn.chat.page({ count: 10 });
              const versAfter = await inn.chat.versions(must(pageAfterChoose.messages[0]).id);

              const picBytes = new Uint8Array([
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1,
              ]);
              const pic = await inn.pictures.add(picBytes, "image/png", "tiny");
              const added = await inn.chat.add({
                text: "Added by addon",
                view: { type: "badge", text: "Note" },
                pictures: [pic],
              });
              await inn.chat.edit(added.messageId, "Edited by addon");
              const editedMsg = await inn.chat.message(added.messageId);
              await inn.chat.restore(added.messageId);
              const restoredMsg = await inn.chat.message(added.messageId);
              await inn.chat.delete(added.messageId);

              await inn.chat.composer.set({ text: "Hello", pictures: [pic] });
              await inn.chat.composer.insert(" world");
              await inn.chat.composer.focus();
              const comp = await inn.chat.composer.get();

              const chars = await inn.library.characters();
              const extraChar = must(chars.find((c) => c.name === "Tobin"));
              const personas = await inn.library.personas();
              await inn.chat.cast.add(extraChar.id);
              const afterAdd = await inn.chat.current();
              const tobinPart = must(must(afterAdd).participants.find((p) => p.name === "Tobin"));
              await inn.chat.cast.update(tobinPart.id, { isMuted: true });
              await inn.chat.cast.reorder(
                must(afterAdd)
                  .participants.map((p) => p.id)
                  .reverse(),
              );
              await inn.chat.cast.setPersona(personas[0]?.id ?? null);
              await inn.chat.cast.replace(tobinPart.id, extraChar.id);
              await inn.chat.cast.remove(tobinPart.id);

              const models = await inn.chat.options.models();
              await inn.chat.options.set({
                title: "Renamed by addon",
                creativity: 0.7,
                replyLength: 512,
                thinking: "low",
                model: models[0]?.id ?? null,
              });
              const opts = await inn.chat.options.get();

              const note = await inn.chat.notes.save({ text: "Remember the ring", isOn: true });
              const notesBefore = await inn.chat.notes.list();
              await inn.chat.notes.delete(note.id);
              const notesAfter = await inn.chat.notes.list();

              const mem = await inn.chat.memory.measure();
              const currentFirst = must((await inn.chat.page({ count: 10 })).messages[0]);
              await inn.chat.memory.setStart(currentFirst.id);
              await inn.chat.memory.setStart(null);
              await inn.chat.scrollTo(firstMsg.id);
              await inn.chat.scrollTo("latest");
              await inn.chat.openDrawer("addons");

              log.summary = {
                curTitle: cur?.title,
                fetchedId: fetched.id,
                versCount: vers.texts.length,
                versIndexAfter: versAfter.index,
                editedHasOrig: editedMsg.hasOriginal,
                editedText: editedMsg.text,
                restoredHasOrig: restoredMsg.hasOriginal,
                restoredText: restoredMsg.text,
                compText: comp.text,
                compPics: comp.pictures.length,
                optsTitle: opts.title,
                optsCreativity: opts.creativity,
                optsReplyLen: opts.replyLength,
                optsThinking: opts.thinking,
                modelsCount: models.length,
                notesBefore: notesBefore.length,
                notesAfter: notesAfter.length,
                memLimit: mem.limit,
                storyId: story.chatId,
              };
            },
          });
          inn.commands.add({
            name: "turns",
            description: "Exercise send, regenerate, continue, undo, writeAsMe",
            execute: async () => {
              const sent = await inn.chat.send({ text: "From addon send" });
              log.sentId = sent.messageId;
            },
          });
        },
      }),
      {
        permissions: ["story.read", "story.write", "chat.control", "prompt", "library.read"],
      },
    );
    await engine.request("characters.save", person("Tobin"));
    await engine.request("personas.save", { name: "Alex", nickname: "", description: "Hero" });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    const uiEvents: unknown[] = [];
    const compEvents: unknown[] = [];
    engine.on("ui", (e) => uiEvents.push(e));
    engine.on("composer", (e) => compEvents.push(e));

    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "doall",
      args: "",
      chatId,
    });

    expect(log.summary).toMatchObject({
      fetchedId: expect.any(String),
      versCount: 2,
      versIndexAfter: 1,
      editedHasOrig: true,
      editedText: "[Test addon] Edited by addon",
      restoredHasOrig: false,
      restoredText: "[Test addon] Added by addon",
      compText: "Hello world",
      compPics: 1,
      optsTitle: "Renamed by addon",
      optsCreativity: 0.7,
      optsReplyLen: 512,
      optsThinking: "low",
      modelsCount: 1,
      notesBefore: 1,
      notesAfter: 0,
      memLimit: expect.any(Number),
      storyId: chatId,
    });
    expect(
      events.some(
        (e) =>
          e.name === "notice" &&
          (e.data as EngineEvents["notice"]).code === "ADDON_DELETED_MESSAGE",
      ),
    ).toBe(true);
    expect(uiEvents).toEqual([
      { chatId, kind: "scrollTo", messageId: expect.any(String) },
      { chatId, kind: "scrollTo", messageId: "latest" },
      { chatId, kind: "openDrawer", tab: "addons" },
    ]);
    expect(compEvents.map((c) => (c as { kind: string }).kind)).toEqual(["set", "insert", "focus"]);

    // Now test chat.send -> reply -> chat.lastPrompt -> chat.regenerate -> chat.continue -> chat.writeAsMe -> chat.undo
    ai.next(["First AI reply."]);
    let done = ended(engine, chatId);
    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "turns",
      args: "",
      chatId,
    });
    const firstTurn = await done;
    expect(firstTurn.status).toBe("complete");

    const openedAfterSend = await engine.request("chats.open", { id: chatId });
    const replyMsg = must(openedAfterSend.messages.at(-1));
    expect(words(replyMsg)).toBe("First AI reply.");

    // Exercise regenerate, continue, writeAsMe, undo via a second command
    let lastPromptCount = 0;
    let draftAfterWriteAsMe = "";
    const { engine: e2, ai: ai2 } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "cycle",
            description: "Cycle turn controls",
            execute: async () => {
              const p = await inn.chat.lastPrompt();
              lastPromptCount = p.length;
              const page = await inn.chat.page({ count: 10 });
              const last = must(page.messages.at(-1));
              await inn.chat.regenerate(last.id);
            },
          });
          inn.commands.add({
            name: "cont",
            description: "Continue",
            execute: async () => {
              const page = await inn.chat.page({ count: 10 });
              await inn.chat.continue(must(page.messages.at(-1)).id);
            },
          });
          inn.commands.add({
            name: "draft",
            description: "Write as me",
            execute: async () => {
              await inn.chat.writeAsMe();
            },
          });
          inn.commands.add({
            name: "checkcomp",
            description: "Check composer",
            execute: async () => {
              draftAfterWriteAsMe = (await inn.chat.composer.get()).text;
              await inn.chat.undo();
            },
          });
        },
      }),
      { permissions: ["story.read", "story.write", "chat.control", "prompt"] },
    );
    const c2 = await tale(e2, "Mara");
    await e2.request("chats.show", { id: c2 });
    ai2.next(["Hello there."]);
    await say(e2, c2, "Hi");

    ai2.next(["Regenerated."]);
    done = ended(e2, c2);
    await e2.request("addons.command", {
      addonId: "test.addon",
      name: "cycle",
      args: "",
      chatId: c2,
    });
    await done;
    expect(lastPromptCount).toBeGreaterThan(0);
    expect(words((await e2.request("chats.open", { id: c2 })).messages.at(-1))).toBe(
      "Regenerated.",
    );

    ai2.next([" And continued."]);
    done = ended(e2, c2);
    await e2.request("addons.command", {
      addonId: "test.addon",
      name: "cont",
      args: "",
      chatId: c2,
    });
    await done;
    expect(words((await e2.request("chats.open", { id: c2 })).messages.at(-1))).toContain(
      "continued",
    );

    ai2.next(["I step forward."]);
    done = ended(e2, c2);
    await e2.request("addons.command", {
      addonId: "test.addon",
      name: "draft",
      args: "",
      chatId: c2,
    });
    await done;
    await e2.request("addons.command", {
      addonId: "test.addon",
      name: "checkcomp",
      args: "",
      chatId: c2,
    });
    expect(draftAfterWriteAsMe).toBe("I step forward.");
    expect((await e2.request("chats.open", { id: c2 })).draft.text).toContain("Hi");
  });

  it("runs all section 6 change steps in order, enforces permissions, and attributes in Prompt Inspector", async () => {
    const order: string[] = [];
    const replyPieces: { index: number; count: number }[] = [];
    let toolArgsSeen: unknown;

    const first = defineAddon({
      register(inn) {
        inn.prompt.inject(() => [
          { id: "first-note", anchor: { zone: "postHistory" }, content: "SECRET_FROM_FIRST" },
        ]);
        inn.tools.add({
          name: "locked_tool",
          parameters: { type: "object", properties: { v: { type: "number" } } },
          execute: (args) => ({ text: `locked:${String(args.v ?? 0)}` }),
        });
        inn.tools.add({
          name: "open_tool",
          parameters: { type: "object", properties: { v: { type: "number" } } },
          execute: (args) => {
            toolArgsSeen = args.v;
            return { text: `raw:${String(args.v ?? 0)}`, data: { v: args.v ?? null } };
          },
        });
      },
    });

    const second = defineAddon({
      register(inn) {
        inn.change.message(({ text }, story) => {
          order.push("message");
          story.state.set({ fromMsg: text });
          return { text: `${text}!` };
        });
        inn.change.speaker((_id, story) => {
          order.push(`speaker:${story.messages.at(-1)?.text ?? ""}`);
          const tobin = story.participants.find((p) => p.name === "Tobin");
          return tobin?.id;
        });
        inn.change.liveText((text) => {
          order.push("liveText");
          return text.replaceAll("--", "—");
        });
        inn.change.reply((text, _story, piece) => {
          order.push(`reply:${piece.index}/${piece.count}`);
          replyPieces.push(piece);
          return `${text} [polished]`;
        });
        inn.change.afterReply((story) => {
          order.push("afterReply");
          story.state.set({
            ...(story.state.get<Record<string, JsonValue>>() ?? {}),
            done: true,
          });
        });
      },
    });

    const sandbox = testSandbox();
    const { ai: aiRun, engine: engRun, events: evRun } = await connected(undefined, { sandbox });
    await install(
      engRun,
      zip(sandbox.add(first), {
        id: "first.addon",
        name: "First",
        permissions: ["prompt", "story.read"],
        tools: [
          { name: "locked_tool", label: "Locked", description: "Locked desc" },
          { name: "open_tool", label: "Open", description: "Open desc" },
        ],
      }),
    );
    await install(
      engRun,
      zip(sandbox.add(second), {
        id: "second.addon",
        name: "Second",
        permissions: ["prompt", "story.read", "chat.look"],
      }),
    );
    const cid = await tale(engRun, "Mara", "Tobin");
    aiRun.next({ text: ["Part--one."], tool: { name: "open_tool", args: { v: 5 } } });
    aiRun.next(["Part--two."]);
    await say(engRun, cid, "Go");

    expect(order[0]).toBe("message");
    expect(order[1]).toBe("speaker:Go!");
    expect(order).toContain("liveText");
    expect(order).toContain("afterReply");
    expect(toolArgsSeen).toBe(5);
    expect(replyPieces).toEqual([
      { index: 0, count: 2 },
      { index: 1, count: 2 },
    ]);

    // Check liveText transformed "--" to "—" in reply events (even with replace), without altering original before change.reply
    const replyEvents = evRun
      .filter((e) => e.name === "reply")
      .map((e) => e.data as EngineEvents["reply"]);
    expect(replyEvents.some((e) => e.piece.includes("—"))).toBe(true);

    const serialized = JSON.stringify(must(aiRun.requests.at(-1)).body);
    expect(serialized).toContain("SECRET_FROM_FIRST");
    expect(serialized).toContain("raw:5");

    // Check Prompt Inspector attribution in sent_prompts
    const lastSent = await engRun.request("prompt.lastSent", { chatId: cid });
    const prompt = lastSent?.prompt as {
      parts: { addedBy?: { name: string }; editedBy?: { name: string }[]; text: string }[];
    };
    expect(
      prompt.parts.some((p) => p.addedBy?.name === "First" && p.text.includes("SECRET_FROM_FIRST")),
    ).toBe(true);
    // Check saved reply was modified by change.reply and original is kept in message_originals
    const opened = await engRun.request("chats.open", { id: cid });
    const reply = must(opened.messages.at(-1));
    expect(reply.hasOriginal).toBe(true);
    expect(words(reply)).toContain("[polished]");
    await engRun.request("messages.restore", { chatId: cid, messageId: reply.id });
    const restored = must((await engRun.request("chats.open", { id: cid })).messages.at(-1));
    expect(restored.hasOriginal).toBe(false);
    expect(words(restored)).not.toContain("[polished]");
  });

  it("keeps the turn working if an addon throws or is slow at any change step", async () => {
    const chaotic = defineAddon({
      register(inn) {
        inn.change.message(() => {
          throw new Error("boom message");
        });
        inn.change.speaker(() => {
          throw new Error("boom speaker");
        });
        inn.change.liveText(async (text) => {
          await new Promise((r) => setTimeout(r, 120));
          return `${text} SLOW`;
        });
        inn.tools.add({
          name: "ping",
          parameters: { type: "object", properties: {} },
          execute: () => ({ text: "pong" }),
        });
        inn.change.reply(() => {
          throw new Error("boom reply");
        });
        inn.change.afterReply(() => {
          throw new Error("boom afterReply");
        });
      },
    });
    const { engine, ai, notices } = await withAddon(chaotic, {
      permissions: ["prompt", "story.read", "chat.look"],
      tools: [{ name: "ping", label: "Ping", description: "Ping" }],
    });
    const chatId = await tale(engine, "Mara");
    ai.next({ tool: { name: "ping", args: {} } });
    ai.next(["Survived."]);
    const turn = await say(engine, chatId, "Hello");
    expect(turn.status).toBe("complete");
    const msg = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    expect(words(msg)).toBe("Survived.");
    expect(notices().filter((n) => n.code === "ADDON_SKIPPED").length).toBeGreaterThanOrEqual(4);
  });

  it("saves user message after change.message, keeps draft if app closes mid-hook, and returns text on cancel", async () => {
    const dir = (await setup()).dir;
    let resumeMsg: (() => void) | undefined;
    let shouldCancel = false;
    const sandbox = testSandbox();
    const gate = defineAddon({
      register(inn) {
        inn.change.message(
          () =>
            new Promise((resolve) => {
              if (shouldCancel) {
                resolve({ cancel: "Hold on" });
                return;
              }
              resumeMsg = () => resolve({ text: "approved" });
            }),
        );
      },
    });
    const { engine, ai } = await connected(dir, { sandbox });
    await install(engine, zip(sandbox.add(gate), { permissions: ["prompt", "story.read"] }));
    const chatId = await tale(engine, "Mara");
    ai.next(["Okay."]);

    const sendPromise = engine.request("turn.send", { chatId, text: "Unsaved move" });
    await expect.poll(() => resumeMsg !== undefined).toBe(true);

    // While waiting on change.message, the message is NOT in messages yet, and IS still in drafts.
    const mid = await engine.request("chats.open", { id: chatId });
    expect(mid.messages.some((m) => words(m) === "Unsaved move")).toBe(false);
    expect(mid.draft.text).toBe("Unsaved move");

    // Simulate closing the app mid-change.message by tearing down and reopening on the same dir.
    await engine.request("turn.stop", { chatId }).catch(() => undefined);
    await sendPromise.catch(() => undefined);
    const sandbox2 = testSandbox();
    const reopened = await connected(dir, { sandbox: sandbox2 });
    const afterReopen = await reopened.engine.request("chats.open", { id: chatId });
    expect(afterReopen.draft.text).toBe("Unsaved move");
    expect(afterReopen.messages.some((m) => words(m) === "Unsaved move")).toBe(false);

    // Cancel returns error and keeps draft intact.
    shouldCancel = true;
    await install(
      reopened.engine,
      zip(sandbox2.add(gate), { permissions: ["prompt", "story.read"] }),
    );
    await expect(
      reopened.engine.request("turn.send", { chatId, text: "Unsaved move" }),
    ).rejects.toMatchObject({ code: "ADDON_CANCELLED" });
    expect((await reopened.engine.request("chats.open", { id: chatId })).draft.text).toBe(
      "Unsaved move",
    );
  });

  it("putting back a deleted message brings back its trackers (excluding removed addons) and user delete erases everything from disk", async () => {
    const tracker = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "mark",
          description: "Set tracker",
          execute: async (args, story) => {
            story.state.set({ hp: Number(args) || 10 });
            return undefined;
          },
        });
        inn.commands.add({
          name: "readhp",
          description: "Read tracker",
          execute: async (_a, story) => ({
            text: `hp=${String(story.state.get<{ hp?: number }>()?.hp ?? "none")}`,
          }),
        });
      },
    });
    const deleter = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "del",
          description: "Delete message",
          execute: async () => {
            const page = await inn.chat.page({ count: 20 });
            const target = must(page.messages.at(-1));
            await inn.chat.delete(target.id);
          },
        });
        inn.commands.add({
          name: "editlast",
          description: "Edit message",
          execute: async () => {
            const page = await inn.chat.page({ count: 20 });
            await inn.chat.edit(must(page.messages.at(-1)).id, "Addon edited copy");
          },
        });
      },
    });
    const temp = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "settemp",
          description: "Set temp state",
          execute: async (_a, story) => {
            story.state.set({ temp: true });
            return undefined;
          },
        });
      },
    });

    const sandbox = testSandbox();
    const { engine, ai, dir } = await connected(undefined, { sandbox });
    await install(engine, zip(sandbox.add(tracker), { id: "tracker.addon", name: "Tracker" }));
    await install(
      engine,
      zip(sandbox.add(deleter), {
        id: "deleter.addon",
        name: "Deleter",
        permissions: ["story.read", "story.write"],
      }),
    );
    await install(engine, zip(sandbox.add(temp), { id: "temp.addon", name: "Temp" }));

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next(["SECRET_REPLY_TOKEN"]);
    await say(engine, chatId, "SECRET_USER_TOKEN");

    // Save trackers at the latest message, then delete it via addon, remove temp addon, and restore it.
    await engine.request("addons.command", {
      addonId: "tracker.addon",
      name: "mark",
      args: "7",
      chatId,
    });
    await engine.request("addons.command", {
      addonId: "temp.addon",
      name: "settemp",
      args: "",
      chatId,
    });
    const beforeDel = await engine.request("chats.open", { id: chatId });
    const deletedId = must(beforeDel.messages.at(-1)).id;

    await engine.request("addons.command", {
      addonId: "deleter.addon",
      name: "del",
      args: "",
      chatId,
    });
    await engine.request("addons.remove", { id: "temp.addon", keepData: false });

    const mid = await engine.request("chats.open", { id: chatId });
    expect(mid.messages.some((m) => m.id === deletedId)).toBe(false);

    await engine.request("messages.restore", { chatId, messageId: deletedId });
    const afterRestore = await engine.request("chats.open", { id: chatId });
    expect(afterRestore.messages.at(-1)?.id).toBe(deletedId);

    // Tracker state came back!
    await engine.request("addons.command", {
      addonId: "tracker.addon",
      name: "readhp",
      args: "",
      chatId,
    });
    const readback = must((await engine.request("chats.open", { id: chatId })).messages.at(-1));
    expect(words(readback)).toBe("hp=7");

    // Edit the message via addon (creating an original), then delete it as USER (with original & in sent_prompts).
    await engine.request("addons.command", {
      addonId: "deleter.addon",
      name: "editlast",
      args: "",
      chatId,
    });
    const userMsgId = must(afterRestore.messages.find((m) => words(m) === "SECRET_USER_TOKEN")).id;
    await engine.request("messages.delete", { chatId, messageId: deletedId });
    await engine.request("messages.delete", { chatId, messageId: userMsgId });

    const dbBytes = readdirSync(join(dir, "db")).map((f) => readFileSync(join(dir, "db", f)));
    expect(dbBytes.some((b) => b.includes(Buffer.from("SECRET_REPLY_TOKEN")))).toBe(false);
    expect(dbBytes.some((b) => b.includes(Buffer.from("SECRET_USER_TOKEN")))).toBe(false);
  });

  it("stops an auto-play addon that replies forever at the spending limit and emits ADDON_LIMIT", async () => {
    const autoplay = defineAddon({
      register(inn) {
        inn.on("reply.ended", () => {
          void inn.chat.reply().catch(() => undefined);
        });
      },
    });
    const { engine, ai, notices } = await withAddon(autoplay, {
      permissions: ["story.read", "chat.control"],
    });
    await engine.request("addons.setLimits", { id: "test.addon", limits: { callsPerHour: 3 } });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    for (let i = 0; i < 6; i += 1) ai.next([`Turn ${i}`]);
    await say(engine, chatId, "Start");
    await expect.poll(() => notices().some((n) => n.code === "ADDON_LIMIT")).toBe(true);
    // 1 initial user-triggered reply + 3 addon-triggered replies = 4 total assistant replies
    const replies = (await engine.request("chats.open", { id: chatId })).messages.filter(
      (m) => m.role === "assistant" && m.parentMessageId !== null,
    );
    expect(replies).toHaveLength(4);
  });
});

describe("step 4: draw", () => {
  it("runs marks find and markAction with permission checks and clamps invalid offsets", async () => {
    const markerAddon = defineAddon({
      register(inn) {
        const logs: string[] = [];
        inn.draw.look([
          {
            when: { role: "assistant" },
            look: { background: "#f3e6c8", text: "#33261a", font: "Hand", showPortrait: false },
          },
        ]);
        inn.draw.marks({
          when: { role: "assistant" },
          find: (text) => {
            const out = [...text.matchAll(/\|\|(.+?)\|\|/g)].map((m, i) => ({
              start: m.index ?? 0,
              end: (m.index ?? 0) + m[0].length,
              style: { blur: true as const },
              tip: "Secret",
              onPress: { action: "reveal", value: i },
            }));
            // Out-of-bounds entry should be filtered out by host.
            return [...out, { start: -1, end: 5 }, { start: 2, end: 99999 }];
          },
          onAction: async (action, story, info) => {
            logs.push(`${action.action}:${String(action.value)}:${info.message?.id ?? "none"}`);
            await story.state.set({ logs });
          },
        });
        inn.draw.part("chat.belowHeader", {
          how: "after",
          render: async (story) => ({
            type: "text",
            text: `revealed=${JSON.stringify((await story.state.get<{ logs?: string[] }>())?.logs ?? [])}`,
          }),
        });
      },
    });
    const { engine, ai } = await withAddon(markerAddon, {
      permissions: ["chat.look", "story.read"],
    });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next(["Read ||this secret|| carefully."]);
    await say(engine, chatId, "Go");

    const listed = await engine.request("addons.list", undefined);
    const info = listed.find((a) => a.id === "test.addon");
    expect(info?.looks).toHaveLength(1);
    expect(info?.marks).toHaveLength(1);
    const markId = info?.marks[0]?.id ?? "";

    const msg = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    expect(msg).toBeDefined();
    const found = await engine.request("addons.marks", {
      addonId: "test.addon",
      markId,
      chatId,
      text: "Read ||this secret|| carefully.",
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.start).toBe(5);
    expect(found[0]?.end).toBe(20);
    expect(found[0]?.style?.blur).toBe(true);

    await engine.request("addons.markAction", {
      addonId: "test.addon",
      markId,
      chatId,
      messageId: msg?.id ?? "",
      action: { action: "reveal", value: 0, inputs: {} },
    });
    const partId = info?.parts[0]?.id ?? "";
    const view = await engine.request("addons.part", { addonId: "test.addon", partId, chatId });
    expect(view).toEqual({
      type: "text",
      text: `revealed=["reveal:0:${msg?.id}"]`,
    });
  });

  it("resolves storyDraw styles, per-story disablement, and takeover precedence", async () => {
    const takeoverDef = defineAddon({
      register(inn) {
        inn.draw.takeover({ frame: "stage", title: "Novel", keepBox: true });
      },
    });
    const { engine } = await withAddon(
      takeoverDef,
      {
        id: "test.novel",
        name: "Visual Novel",
        permissions: ["chat.look", "story.read"],
        chatCss: "chat.css",
        fonts: [{ name: "Hand", file: "assets/hand.woff2" }],
        frames: [{ id: "stage", file: "stage.js" }],
      },
      {
        "chat.css": `[data-part="message.body"] { font-family: "Hand"; }`,
        "stage.js": `export default (frame) => { frame.spot("aboveBox", { x: 0, y: 0, width: 320, height: 48 }); }`,
        "assets/hand.woff2": "font-bytes",
      },
    );
    const chatA = await tale(engine, "Aria");
    const chatB = await tale(engine, "Bram");

    // Global takeover setting applies to all stories by default.
    await engine.request("settings.set", { takeoverAddonId: "test.novel" });
    const drawA1 = await engine.request("addons.storyDraw", { chatId: chatA });
    expect(drawA1.styles).toHaveLength(1);
    expect(drawA1.styles[0]?.css).toContain('font-family: "Hand"');
    expect(drawA1.styles[0]?.fonts).toEqual([{ name: "Hand", file: "assets/hand.woff2" }]);
    expect(drawA1.takeover.configuredAddonId).toBe("test.novel");
    expect(drawA1.takeover.active).toMatchObject({
      addonId: "test.novel",
      frame: "stage",
      title: "Novel",
      keepBox: true,
    });

    // Story-level explicit disable (`""`) overrides global takeover while chatB keeps it.
    await engine.request("chats.update", { id: chatA, takeoverAddonId: "" });
    expect(
      (await engine.request("addons.storyDraw", { chatId: chatA })).takeover.active,
    ).toBeNull();
    expect(
      (await engine.request("addons.storyDraw", { chatId: chatB })).takeover.active?.addonId,
    ).toBe("test.novel");

    // Turning off the addon in chatB drops its styles, parts, and takeover only in chatB.
    await engine.request("addons.setStoryEnabled", {
      chatId: chatB,
      addonId: "test.novel",
      enabled: false,
    });
    const drawB2 = await engine.request("addons.storyDraw", { chatId: chatB });
    expect(drawB2.disabledAddonIds).toEqual(["test.novel"]);
    expect(drawB2.styles).toHaveLength(0);
    expect(drawB2.takeover.active).toBeNull();
  });
});

describe("step 5: presets and screens", () => {
  it("runs combat preset on default and mismatched presets, keeps saved/exported presets pure, and preserves values when toggled off", async () => {
    const combatDef = defineAddon({
      register(inn) {
        inn.preset.extend({
          id: "combat",
          sections: [
            {
              id: "combat",
              title: "Combat",
              controls: [
                {
                  id: "lethality",
                  type: "radio",
                  label: "How deadly",
                  defaultValue: "fair",
                  options: [
                    {
                      value: "fair",
                      label: "Fair",
                      prompt: "Fights hurt {{char}}, but heroes rarely die.",
                    },
                    {
                      value: "brutal",
                      label: "Brutal",
                      prompt: "Any fight with {{user}} can kill.",
                    },
                  ],
                },
              ],
            },
          ],
          blocks: [{ id: "mood", name: "Current mood", prompt: "" }],
          places: { lethality: { after: "craftRules" }, mood: { at: "afterStory" } },
          lines: [
            {
              target: "proseStyle:atmospheric",
              how: "append",
              text: "Describe {{char}}'s wounds by feel, not gore.",
            },
          ],
          fill: (_story, values) => ({
            mood: `The mood for {{user}} is ${values.lethality === "brutal" ? "deadly" : "tense"}.`,
          }),
        });
        inn.commands.add({
          name: "inspectpreset",
          description: "Read layered preset",
          execute: async () => {
            const cur = await inn.preset.current();
            return {
              text: JSON.stringify({
                hasSection: cur?.preset.sections.some((s) => s.id === "test.combat/combat"),
                lethality: cur?.values["test.combat/lethality"],
              }),
            };
          },
        });
      },
    });

    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    // Baseline prompt before installing combat add-on (with proseStyle = atmospheric).
    await engine.request("chats.update", {
      id: chatId,
      presetId: "thelazyinn.hearthside-default",
      presetValues: { proseStyle: "atmospheric" },
    });
    ai.next(["Baseline reply"]);
    await say(engine, chatId, "Look around");
    const baseline = (await engine.request("prompt.lastSent", { chatId }))?.prompt as {
      parts: { source: string; text: string }[];
    };

    // Install combat add-on.
    await install(
      engine,
      zip(sandbox.add(combatDef), {
        id: "test.combat",
        name: "Combat",
        permissions: ["prompt", "story.read"],
      }),
    );

    // Choose brutal in story presetValues + save a user default on a copy preset.
    await engine.request("chats.update", {
      id: chatId,
      presetValues: { proseStyle: "atmospheric", "test.combat/lethality": "brutal" },
    });
    ai.next(["Combat reply"]);
    await say(engine, chatId, "Draw sword");
    const withCombat = (await engine.request("prompt.lastSent", { chatId }))?.prompt as {
      parts: {
        source: string;
        text: string;
        addedBy?: { addonId: string; name: string };
        editedBy?: { addonId: string; name: string }[];
      }[];
    };

    const craftIdx = withCombat.parts.findIndex((p) => p.source === "preset:craftRules");
    const lethalityIdx = withCombat.parts.findIndex(
      (p) => p.source === "preset:test.combat/lethality",
    );
    expect(craftIdx).toBeGreaterThan(-1);
    expect(lethalityIdx).toBe(craftIdx + 1);
    expect(withCombat.parts[lethalityIdx]?.text).toBe("Any fight with You can kill.");
    expect(withCombat.parts[lethalityIdx]?.addedBy).toEqual({
      addonId: "test.combat",
      name: "Combat",
    });

    const prosePart = withCombat.parts.find((p) => p.source === "preset:proseStyle");
    // Single character in story -> {{char}} resolves to Mara.
    expect(prosePart?.text).toContain("Describe Mara's wounds by feel, not gore.");
    expect(prosePart?.editedBy).toEqual([{ addonId: "test.combat", name: "Combat" }]);

    const moodPart = withCombat.parts.find((p) => p.source === "preset:test.combat/mood");
    expect(moodPart?.text).toBe("The mood for You is deadly.");
    expect(moodPart?.addedBy).toEqual({ addonId: "test.combat", name: "Combat" });
    const historyIdx = withCombat.parts.findIndex((p) => p.source.startsWith("history:"));
    expect(moodPart ? withCombat.parts.indexOf(moodPart) : -1).toBeGreaterThan(historyIdx);

    // `inn.preset.current()` returns layered preset & resolved prefixed value.
    await engine.request("addons.command", {
      addonId: "test.combat",
      name: "inspectpreset",
      args: "",
      chatId,
    });
    const cmdMsg = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    expect(cmdMsg).toBeDefined();
    if (!cmdMsg) return;
    expect(JSON.parse(words(cmdMsg))).toEqual({ hasSection: true, lethality: "brutal" });

    // Saved and exported presets NEVER contain layered additions.
    const savedPreset = await engine.request("presets.get", {
      id: "thelazyinn.hearthside-default",
    });
    expect(savedPreset.preset.sections.some((s) => s.id.includes("combat"))).toBe(false);
    const exported = await engine.request("library.export", {
      kind: "presets",
      id: "thelazyinn.hearthside-default",
    });
    const exportedJson = JSON.parse(await exported.content.text()) as {
      sections: { id: string }[];
    };
    expect(exportedJson.sections.some((s) => s.id.includes("combat"))).toBe(false);

    // Turning off per-preset leaves prompt letter-for-letter identical (for matching preset parts)
    // and keeps prefixed user choice in chats.presetValuesJson!
    await engine.request("presets.setAddonEnabled", {
      presetId: "thelazyinn.hearthside-default",
      addonId: "test.combat",
      enabled: false,
    });
    ai.next(["Off reply"]);
    await say(engine, chatId, "After off");
    const afterOff = (await engine.request("prompt.lastSent", { chatId }))?.prompt as {
      parts: { source: string; text: string }[];
    };
    const pickPresetPart = (parts: { source: string; text: string; role?: string }[]) =>
      parts
        .filter((p) => p.source.startsWith("preset:"))
        .map((p) => ({ source: p.source, role: p.role, text: p.text }));
    expect(pickPresetPart(afterOff.parts)).toEqual(pickPresetPart(baseline.parts));

    // Turning it back on brings back the user's saved "brutal" choice!
    await engine.request("presets.setAddonEnabled", {
      presetId: "thelazyinn.hearthside-default",
      addonId: "test.combat",
      enabled: true,
    });
    const openedStory = await engine.request("chats.open", { id: chatId });
    expect((openedStory.presetValues as Record<string, unknown>)["test.combat/lethality"]).toBe(
      "brutal",
    );

    // Mismatched preset lacking `craftRules` and `proseStyle:atmospheric` falls back and surfaces in PromptInspector.
    const { id: customPresetId } = await engine.request("presets.save", {
      preset: {
        schemaVersion: "lazyinn-preset/v1",
        id: "minimal",
        name: "Minimal",
        sections: [],
        blocks: [{ id: "intro", name: "Intro", role: "system", prompt: "Write as {{char}}." }],
        order: [
          "intro",
          "@anchor:staticPrefix",
          "@anchor:beforeHistory",
          "@history",
          "@anchor:postHistory",
        ],
      },
    });
    await engine.request("chats.update", { id: chatId, presetId: customPresetId });
    ai.next(["Minimal reply"]);
    await say(engine, chatId, "Test minimal");
    const minimalPrompt = (await engine.request("prompt.lastSent", { chatId }))?.prompt as {
      parts: { source: string; text: string }[];
      presetNotices?: { addonId: string; kind: string; target?: string; message: string }[];
    };
    const minLethalityIdx = minimalPrompt.parts.findIndex(
      (p) => p.source === "preset:test.combat/lethality",
    );
    const minHistIdx = minimalPrompt.parts.findIndex((p) => p.source.startsWith("history:"));
    expect(minLethalityIdx).toBeGreaterThan(-1);
    expect(minLethalityIdx).toBeLessThan(minHistIdx);
    expect(minimalPrompt.presetNotices?.some((n) => n.kind === "missingPlaceTarget")).toBe(true);
    expect(minimalPrompt.presetNotices?.some((n) => n.kind === "missingLineTarget")).toBe(true);
  });

  it("handles stacking order, hide, ownIds priority, fill without place, and prompt token limits", async () => {
    const addonA = defineAddon({
      register(inn) {
        inn.preset.extend({
          id: "a",
          sections: [
            {
              id: "secA",
              title: "Sec A",
              controls: [
                {
                  // Matches preset's `pov` id — `ownIds` comes first in showWhen/lines/places!
                  id: "pov",
                  type: "toggle",
                  label: "Own POV",
                  defaultValue: true,
                  prompt: "Addon A own pov",
                },
                {
                  id: "cond",
                  type: "text",
                  label: "Cond",
                  defaultValue: "yes",
                  prompt: "Conditional on own pov",
                  showWhen: { control: "pov", eq: true },
                },
              ],
            },
          ],
          places: { pov: { at: "beforeStory" }, cond: { after: "pov" } },
          lines: [
            { target: "corePremise", how: "replace", text: "Replaced by A" },
            { target: "corePremise", how: "prepend", text: "Prepend A:" },
            { target: "responseLength", how: "hide" },
          ],
          fill: () => ({ unplaced: "Auto placed after story" }),
        });
      },
    });
    const addonB = defineAddon({
      register(inn) {
        inn.preset.extend({
          id: "b",
          lines: [
            { target: "corePremise", how: "replace", text: "Replaced by B." },
            { target: "corePremise", how: "append", text: "Append B." },
          ],
        });
      },
    });

    const sandbox = testSandbox();
    const { engine, ai } = await connected(undefined, { sandbox });
    await install(
      engine,
      zip(sandbox.add(addonA), { id: "a.addon", name: "Addon A", permissions: ["prompt"] }),
    );
    await install(
      engine,
      zip(sandbox.add(addonB), { id: "b.addon", name: "Addon B", permissions: ["prompt"] }),
    );
    await engine.request("settings.set", { addonOrder: ["a.addon", "b.addon"] });

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });
    ai.next(["Stacked reply"]);
    await say(engine, chatId, "Go");

    const sent = (await engine.request("prompt.lastSent", { chatId }))?.prompt as {
      parts: { source: string; text: string }[];
    };
    const corePart = sent.parts.find((p) => p.source === "preset:corePremise");
    expect(corePart?.text).toBe("Prepend A: Replaced by B. Append B.");

    // `responseLength` was hidden by A -> omitted from prompt, still visible on screen metadata!
    expect(sent.parts.some((p) => p.source === "preset:responseLength")).toBe(false);
    const layeredScreen = await engine.request("presets.layered", { chatId });
    expect(layeredScreen.layered.hiddenControls.responseLength).toEqual([
      { addonId: "a.addon", name: "Addon A" },
    ]);
    expect(
      layeredScreen.layered.preset.sections.some((s) =>
        s.controls.some((c) => c.id === "responseLength"),
      ),
    ).toBe(true);

    // `ownIds` came first: `a.addon/pov` + `a.addon/cond` placed before story!
    expect(sent.parts.some((p) => p.source === "preset:a.addon/pov")).toBe(true);
    expect(sent.parts.some((p) => p.source === "preset:a.addon/cond")).toBe(true);

    // `fill` without a place went to `afterStory`.
    const unplacedIdx = sent.parts.findIndex((p) => p.source === "preset:a.addon/unplaced");
    const histIdx = sent.parts.findIndex((p) => p.source.startsWith("history:"));
    expect(unplacedIdx).toBeGreaterThan(histIdx);
  });

  it("supports pages (worksIn: page) and per-story settings with reset to general default", async () => {
    const pageAddon = defineAddon({
      register(inn) {
        let count = 0;
        inn.pages.add({
          id: "home",
          title: "Standalone Page",
          render: () => ({
            type: "column",
            children: [
              { type: "text", text: `count=${count}` },
              { type: "button", label: "Bump", onPress: { action: "bump" } },
            ],
          }),
          onAction: (action) => {
            if (action.action === "bump") count += 1;
          },
        });
      },
    });
    const storyOptsAddon = defineAddon({
      register(inn) {
        inn.settings.define([
          { kind: "text", name: "style", label: "Style", value: "watercolour", perStory: true },
        ]);
        inn.commands.add({
          name: "style",
          description: "Read effective style",
          execute: async (_args, story) => ({ text: `style=${String(story.settings.style)}` }),
        });
      },
    });

    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    await install(
      engine,
      zip(sandbox.add(pageAddon), {
        id: "page.addon",
        name: "Page Addon",
        worksIn: ["page"],
      }),
    );
    await install(
      engine,
      zip(sandbox.add(storyOptsAddon), {
        id: "style.addon",
        name: "Style Addon",
        worksIn: ["story"],
      }),
    );

    const view1 = await engine.request("addons.page", { addonId: "page.addon", pageId: "home" });
    expect(view1).toMatchObject({ type: "column" });
    await engine.request("addons.pageAction", {
      addonId: "page.addon",
      pageId: "home",
      action: { action: "bump", inputs: {} },
    });
    const view2 = await engine.request("addons.page", { addonId: "page.addon", pageId: "home" });
    expect(JSON.stringify(view2)).toContain("count=1");

    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    await engine.request("addons.saveSettings", {
      addonId: "style.addon",
      values: { style: "oil" },
    });
    await engine.request("addons.saveStorySettings", {
      chatId,
      addonId: "style.addon",
      values: { style: "anime" },
    });

    const storyList1 = await engine.request("addons.storyAddons", { chatId });
    const entry1 = storyList1.find((a) => a.addonId === "style.addon");
    expect(entry1?.values.style).toBe("anime");
    expect(entry1?.generalValues.style).toBe("oil");
    expect(entry1?.overriddenKeys).toEqual(["style"]);

    await engine.request("addons.command", {
      addonId: "style.addon",
      name: "style",
      args: "",
      chatId,
    });
    expect(words((await engine.request("chats.open", { id: chatId })).messages.at(-1))).toBe(
      "style=anime",
    );

    // Reset story override -> falls back to general "oil".
    await engine.request("addons.saveStorySettings", {
      chatId,
      addonId: "style.addon",
      values: { style: null },
    });
    await engine.request("addons.command", {
      addonId: "style.addon",
      name: "style",
      args: "",
      chatId,
    });
    expect(words((await engine.request("chats.open", { id: chatId })).messages.at(-1))).toBe(
      "style=oil",
    );
  });
});

describe("step 6: bundled add-ons and upgrades", () => {
  it("migrates v1 rpg-tools state in SQLite, shares hp with rollback, and wires dice window + tray", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-step6-"));
    const sandbox = testSandbox();

    // 1. Seed a chat with a reply & v1 rpg-tools state (stateVersion = 1) directly in DB.
    const oldRpgCode = sandbox.add(
      defineAddon({
        register(inn) {
          inn.tools.add({
            name: "track_v1",
            parameters: { type: "object", properties: {} },
            execute: (_args, story) => {
              story.state.set({
                characters: [
                  {
                    name: "Mara",
                    meters: [{ name: "HP", value: 10, max: 12 }],
                    facts: [],
                    items: [],
                  },
                ],
              });
              return { text: "ok" };
            },
          });
        },
      }),
    );
    const seedPlatform = createNodePlatform(dir);
    const { createEngine: makeEngine } = await import("../src/index.js");
    const { fakeAi } = await import("./fake-ai.js");
    const seedAi = await fakeAi();
    const seedEngine = makeEngine({
      platform: seedPlatform,
      appVersion: "test",
      sandbox,
      bundledAddons: [
        {
          manifest: {
            ...rpgToolsManifest,
            version: "0.0.9",
            stateVersion: 1,
            tools: [{ name: "track_v1", label: "Track", description: "Seed v1 tracker state." }],
          },
          main: oldRpgCode,
        },
      ],
    });
    expect((await seedEngine.request("app.start")).status).toBe("ready");
    const { id: connId } = await seedEngine.request("connections.save", {
      name: "Test",
      protocol: "openai-completions",
      baseUrl: seedAi.url,
      usesKey: true,
      key: "k",
    });
    await seedEngine.request("connections.test", { id: connId });
    await seedEngine.request("settings.set", {
      mainModel: { connectionId: connId, modelId: "m" },
      autoTitles: false,
      setUpStories: false,
      checkCards: false,
    });
    const chatId = await tale(seedEngine, "Mara");
    await seedEngine.request("chats.show", { id: chatId });

    seedAi.next({ tool: { name: "track_v1", args: {} } }, ["First reply."]);
    await say(seedEngine, chatId, "Enter tavern");

    // Verify raw v1 state row in SQLite before upgrade.
    const v1Rows = await seedPlatform.db.query(
      "main",
      "SELECT dataVersion, stateJson FROM node_state WHERE addonId = ?",
      ["thelazyinn.rpg-tools"],
    );
    expect(v1Rows.some((r) => r.dataVersion === 1)).toBe(true);
    await seedAi.close();
    await seedPlatform.close();

    // 2. Restart engine on the SAME DB with rebuilt 0.3 bundled addons (stateVersion = 2).
    const helperAddon = defineAddon({
      register(inn) {
        inn.commands.add({
          name: "trap",
          description: "Deals trap damage via shared hp",
          execute: async (_args, story) => {
            const updated = await inn.shared.change(
              "thelazyinn.rpg-tools",
              "hp",
              { character: "Mara", delta: -4 },
              story,
            );
            return { text: JSON.stringify(updated) };
          },
        });
      },
    });
    const bundledAddons = [{ manifest: rpgToolsManifest, main: sandbox.add(rpgToolsAddon) }];
    const { engine, ai } = await setup(dir, undefined, { sandbox, bundledAddons });
    const { id: nextConnId } = await engine.request("connections.save", {
      name: "Test",
      protocol: "openai-completions",
      baseUrl: ai.url,
      usesKey: true,
      key: "k",
    });
    await engine.request("connections.test", { id: nextConnId });
    await engine.request("settings.set", {
      mainModel: { connectionId: nextConnId, modelId: "m" },
      autoTitles: false,
      setUpStories: false,
      checkCards: false,
    });
    await engine.request("chats.show", { id: chatId });

    await expect
      .poll(async () => {
        const list = await engine.request("addons.list");
        return list.find((a) => a.id === "thelazyinn.rpg-tools")?.status;
      })
      .toBe("running");

    const list = await engine.request("addons.list");
    const rpgInfo = list.find((a) => a.id === "thelazyinn.rpg-tools");
    const partId = rpgInfo?.glances[0]?.id ?? "";
    expect(partId).toBeTruthy();

    // v1 state migrated seamlessly to v2 -> renders the trackers glance
    const glance = await engine.request("addons.part", {
      addonId: "thelazyinn.rpg-tools",
      partId,
      chatId,
    });
    expect(JSON.stringify(glance)).toContain('"label":"HP","value":10,"max":12');

    expect(list.flatMap((a) => a.buttons.map((b) => `${a.id}:${b.id}:${b.place}`)).sort()).toEqual(
      expect.arrayContaining(["thelazyinn.rpg-tools:trackers:tray"]),
    );

    // External addon mutates shared `hp` via `shared.change`, then turn 2 tracks Gold -> undo/swipe rolls back!
    await install(
      engine,
      zip(sandbox.add(helperAddon), {
        id: "test.traps",
        name: "Traps",
        permissions: ["story.read"],
        requires: [{ id: "thelazyinn.rpg-tools", version: "^0.1.0" }],
      }),
    );

    await engine.request("addons.command", {
      addonId: "test.traps",
      name: "trap",
      args: "",
      chatId,
    });
    const afterTrap = await engine.request("addons.part", {
      addonId: "thelazyinn.rpg-tools",
      partId,
      chatId,
    });
    expect(JSON.stringify(afterTrap)).toContain('"label":"HP","value":6,"max":12');

    // AI calls update_tracker on turn 2 (HP -2 -> 4/12), then swipe / undo rolls back!
    ai.next(
      {
        tool: {
          name: "update_tracker",
          args: { character: "Mara", meter: "HP", add: -2 },
        },
      },
      ["Oof."],
    );
    await say(engine, chatId, "Step on spike");
    const atTurn2 = await engine.request("addons.part", {
      addonId: "thelazyinn.rpg-tools",
      partId,
      chatId,
    });
    expect(JSON.stringify(atTurn2)).toContain('"label":"HP","value":4,"max":12');

    // Swipe turn 2's reply -> rolls back HP to pre-turn-2 value (6/12).
    const leafId = (await engine.request("chats.open", { id: chatId })).messages.at(-1)?.id;
    expect(leafId).toBeTruthy();
    if (!leafId) return;
    ai.next(["Missed!"]);
    await engine.request("turn.regenerate", { chatId, messageId: leafId });
    await ended(engine, chatId);
    const afterSwipe = await engine.request("addons.part", {
      addonId: "thelazyinn.rpg-tools",
      partId,
      chatId,
    });
    expect(JSON.stringify(afterSwipe)).toContain('"label":"HP","value":6,"max":12');

    // Undo rolls back further cleanly.
    await engine.request("turn.undo", { chatId });
    const afterUndo = await engine.request("addons.part", {
      addonId: "thelazyinn.rpg-tools",
      partId,
      chatId,
    });
    expect(JSON.stringify(afterUndo)).toContain('"label":"HP","value":6,"max":12');
  });

  it("runs rpg-tools dice floating window with auto fallback", async () => {
    const sandbox = testSandbox();
    const bundledAddons = [{ manifest: rpgToolsManifest, main: sandbox.add(rpgToolsAddon) }];
    const { engine, ai } = await connected(undefined, { sandbox, bundledAddons });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.show", { id: chatId });

    await expect
      .poll(async () => {
        const list = await engine.request("addons.list");
        return list.find((a) => a.id === "thelazyinn.rpg-tools")?.status;
      })
      .toBe("running");

    // roll_dice opens floating `dice` window; pressing "Roll dice" answers & finishes turn!
    ai.next(
      {
        tool: {
          name: "roll_dice",
          args: { notation: "2d6+1", reason: "Jump" },
        },
      },
      ["Leapt across."],
    );
    const turnDone = say(engine, chatId, "Jump gap");
    try {
      await expect
        .poll(async () => (await engine.request("addons.windows")).some((w) => w.id === "dice"), {
          timeout: 3000,
        })
        .toBe(true);
    } catch (err) {
      const opened = await engine.request("chats.open", { id: chatId });
      throw new Error(
        `No dice window. reqTools=${JSON.stringify(ai.requests.map((r) => r.body.tools?.map((t) => t.function.name)))}, msgs=${JSON.stringify(opened.messages.map((m) => m.parts))}, win=${JSON.stringify(await engine.request("addons.windows"))}`,
        { cause: err },
      );
    }
    await engine.request("addons.panelAction", {
      addonId: "thelazyinn.rpg-tools",
      panelId: "dice",
      chatId,
      action: {
        action: "roll",
        value: { notation: "2d6+1", mode: "normal", reason: "Jump" },
        inputs: {},
      },
    });
    await turnDone;
    const msg = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    const callPart = msg?.parts.find((p) => p.type === "tool_call");
    expect(callPart?.type === "tool_call" ? callPart.result?.text : undefined).toMatch(
      /Jump: 2d6\+1/,
    );
  });
});

describe("inn.ai.decide", () => {
  const request = {
    state: "Mara draws her knife.",
    questions: {
      music: { question: "Which music fits?", options: { calm: "Quiet scenes", fight: "Danger" } },
      rain: { question: "Is it raining?", options: { yes: "Rain falls", no: "It is dry" } },
    },
  };

  it("picks one option for each question, or none, and counts as one request", async () => {
    const got: unknown[] = [];
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              const tries = [
                request,
                request,
                { state: "", questions: { one: { question: "?", options: { a: "Only one" } } } },
              ];
              for (const one of tries) {
                got.push(await inn.ai.decide(one).catch((error) => error.code));
              }
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    ai.next(["music: fight\nrain: perhaps"], { status: 400, body: "{}" });
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.command", {
      addonId: "test.addon",
      name: "go",
      args: "",
      chatId,
    });
    expect(got).toEqual([{ music: "fight", rain: null }, "AI_UNAVAILABLE", "VALIDATION_ERROR"]);
    expect(ai.requests).toHaveLength(2);
  });

  it("tells questions apart that differ only in capitals", async () => {
    const got: unknown[] = [];
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              const one = { question: "?", options: { a: "One", b: "Two" } };
              got.push(await inn.ai.decide({ state: "", questions: { Mood: one, mood: one } }));
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    ai.next(["Mood: a\nmood: b"]);
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.command", { addonId: "test.addon", name: "go", args: "", chatId });
    expect(got).toEqual([{ Mood: "a", mood: "b" }]);
  });

  it("needs the permission to use the AI", async () => {
    const got: unknown[] = [];
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              got.push(await inn.ai.decide(request).catch((error) => error.code));
              return undefined;
            },
          });
        },
      }),
    );
    const chatId = await tale(engine, "Mara");
    await engine.request("addons.command", { addonId: "test.addon", name: "go", args: "", chatId });
    expect(got).toEqual(["PERMISSION_DENIED"]);
  });
});

describe("inn.ai.picture", () => {
  it("illustrates a message through the app, and says when no model is chosen", async () => {
    const got: unknown[] = [];
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              got.push(await inn.ai.picture({ what: "the inn" }).catch((error) => error.code));
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    const chatId = await tale(engine, "Mara");
    const go = () =>
      engine.request("addons.command", { addonId: "test.addon", name: "go", args: "", chatId });
    await go();
    const { mainModel } = await engine.request("settings.get");
    await engine.request("settings.set", {
      picturePainter: {
        kind: "builtin",
        connectionId: mainModel?.connectionId as string,
        modelId: "painter",
      },
    });
    ai.next([JSON.stringify({ prompt: "The inn", people: [] })]);
    const painting = new Promise((resolve) =>
      engine.on("picture.stage", (event) => event.stage === "painting" && resolve(event.chatId)),
    );
    await go();
    expect(got).toEqual(["AI_UNAVAILABLE", undefined]);
    expect(await painting).toBe(chatId);
    expect(JSON.stringify(ai.requests[0]?.body)).toContain("the inn");
  });

  it("allows about ten pictures an hour", async () => {
    const got: unknown[] = [];
    const { engine, ai } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              got.push(await inn.ai.picture().catch((error) => error.code));
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    const chatId = await tale(engine, "Mara");
    const { mainModel } = await engine.request("settings.get");
    await engine.request("settings.set", {
      picturePainter: {
        kind: "builtin",
        connectionId: mainModel?.connectionId as string,
        modelId: "painter",
      },
    });
    for (let i = 0; i < 11; i++) {
      ai.next({ status: 400, body: "{}" });
      const over = new Promise((resolve) => engine.on("notice", resolve));
      await engine.request("addons.command", {
        addonId: "test.addon",
        name: "go",
        args: "",
        chatId,
      });
      await over;
    }
    expect(got).toEqual([...Array(10).fill(undefined), "LIMIT"]);
  });
});

describe("inn.ai.readAloud", () => {
  it("asks the screen to read the latest message once a voice is chosen", async () => {
    const got: unknown[] = [];
    const { engine } = await withAddon(
      defineAddon({
        register(inn) {
          inn.commands.add({
            name: "go",
            description: "x",
            execute: async () => {
              got.push(await inn.ai.readAloud().catch((error) => error.code));
              return undefined;
            },
          });
        },
      }),
      { permissions: ["ai"] },
    );
    const chatId = await tale(engine, "Mara");
    const asked: unknown[] = [];
    engine.on("ui", (event) => asked.push(event));
    const go = () =>
      engine.request("addons.command", { addonId: "test.addon", name: "go", args: "", chatId });
    await go();
    await engine.request("chats.show", { id: chatId });
    await go();
    const { mainModel } = await engine.request("settings.get");
    await engine.request("settings.set", { speechModel: mainModel });
    await go();
    expect(got).toEqual(["NOT_FOUND", "AI_UNAVAILABLE", undefined]);
    expect(asked).toEqual([{ chatId, kind: "readAloud", messageId: expect.any(String) }]);
  });
});
