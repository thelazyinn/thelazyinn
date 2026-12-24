import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { answerPatterns, PatternRunner, type PatternWorker } from "../src/lore/patterns.js";
import { connected, say, setup, tale } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

/** The app's worker code in a Node thread. */
function patternWorker(): PatternWorker {
  const thread = new Worker(
    `const { parentPort } = require("node:worker_threads");
     const scope = {
       postMessage: (message) => parentPort.postMessage(message),
       set onmessage(listener) { parentPort.on("message", (data) => listener({ data })); },
     };
     (${answerPatterns.toString()})(scope);`,
    { eval: true },
  );
  const worker: PatternWorker = {
    postMessage: (message) => thread.postMessage(message),
    terminate: () => void thread.terminate(),
    onmessage: null,
    onerror: null,
  };
  thread.on("message", (data) => worker.onmessage?.({ data }));
  thread.on("error", (error) => worker.onerror?.(error));
  return worker;
}

const endless = { source: "^(a+)+$", flags: "" };
const trap = `${"a".repeat(60)}!`;

describe("running search patterns", () => {
  it("answers in order, and goes on after one that never ends", async () => {
    let started = 0;
    const runner = new PatternRunner(() => {
      started += 1;
      return patternWorker();
    });
    const wyrm = { source: "wy(r|v)m", flags: "i" };
    expect(
      await runner.run([
        { pattern: wyrm, text: "A WYRM" },
        { pattern: endless, text: trap },
        { pattern: wyrm, text: "a cat" },
        { pattern: endless, text: "aaa" },
      ]),
    ).toEqual([true, null, false, null]);
    expect(runner.isSlow(endless)).toBe(true);
    expect(started).toBe(2);
    // It isn't tried again.
    expect(await runner.run([{ pattern: endless, text: "aaa" }])).toEqual([null]);
    expect(started).toBe(2);
    runner.close();
  });
});

const entry = (name: string, keys: string[], rules: Record<string, string | boolean> = {}) => ({
  name,
  content: `About ${name}.`,
  keys,
  isEnabled: true,
  rules,
  priority: 0,
});
const world = (entries: ReturnType<typeof entry>[]) => ({
  name: "World",
  description: "",
  isGlobal: true,
  isEnabled: true,
  scanDepth: null,
  tokenBudget: null,
  recursiveScanning: false,
  entries,
});
type App = Awaited<ReturnType<typeof connected>>;
const lastPrompt = (app: App) => JSON.stringify(app.ai.requests.at(-1)?.body.messages);

describe("lorebooks in a story", () => {
  it("adds matching entries to the prompt without any addon", async () => {
    const app = await connected(undefined, { patternWorker });
    await app.engine.request("lorebooks.save", {
      ...world([
        entry("Dragon", ["dragon"]),
        entry("Ghost", ["gh[ou]st"], { useRegex: true }),
        entry("Law", [], { constant: true }),
        entry("Sea", ["sea"]),
      ]),
    });
    const chatId = await tale(app.engine, "Mara");
    await say(app.engine, chatId, "A dragon and a ghust!");
    expect(lastPrompt(app)).toContain("About Dragon.");
    expect(lastPrompt(app)).toContain("About Ghost.");
    expect(lastPrompt(app)).toContain("About Law.");
    expect(lastPrompt(app)).not.toContain("About Sea.");

    const { books } = await app.engine.request("lore.inUse", { chatId });
    expect(books[0]?.entries.map((e) => [e.name, e.why])).toEqual([
      ["Dragon", 'Matched "dragon"'],
      ["Ghost", 'Matched "gh[ou]st"'],
      ["Law", "Always on"],
    ]);
    const memory = await app.engine.request("memory.measure", { chatId });
    expect(memory.parts.lore).toBeGreaterThan(0);
  });

  it("can be switched off for one story and for all", async () => {
    const app = await connected(undefined, { patternWorker });
    await app.engine.request("lorebooks.save", world([entry("Law", [], { constant: true })]));
    const chatId = await tale(app.engine, "Mara");
    const other = await tale(app.engine, "Finn");
    await app.engine.request("lore.setOnHere", { chatId, isOn: false });
    await say(app.engine, chatId, "Hi");
    expect(lastPrompt(app)).not.toContain("About Law.");
    await say(app.engine, other, "Hi");
    expect(lastPrompt(app)).toContain("About Law.");
    await app.engine.request("settings.set", { loreIsOn: false });
    await say(app.engine, other, "Hi");
    expect(lastPrompt(app)).not.toContain("About Law.");
  });

  it("follows an edited book at once", async () => {
    const app = await connected(undefined, { patternWorker });
    const { id } = await app.engine.request(
      "lorebooks.save",
      world([entry("Law", [], { constant: true })]),
    );
    const chatId = await tale(app.engine, "Mara");
    await say(app.engine, chatId, "Hi");
    await app.engine.request("lorebooks.save", {
      id,
      ...world([entry("Tide", [], { constant: true })]),
    });
    await say(app.engine, chatId, "Hi");
    expect(lastPrompt(app)).toContain("About Tide.");
    expect(lastPrompt(app)).not.toContain("About Law.");
  });

  it("still replies when a pattern never ends, and says which", async () => {
    const app = await connected(undefined, { patternWorker });
    await app.engine.request(
      "lorebooks.save",
      world([entry("Trap", ["(a+)+$"], { useRegex: true }), entry("Dragon", ["dragon"])]),
    );
    const chatId = await tale(app.engine, "Mara");
    await say(app.engine, chatId, `dragon`);
    await say(app.engine, chatId, trap);
    expect(lastPrompt(app)).toContain("About Dragon.");
    const { books } = await app.engine.request("lore.inUse", { chatId });
    expect(books[0]?.slowPatterns).toEqual([{ entry: "Trap", pattern: "(a+)+$" }]);
    expect(
      app.events.filter((event) => (event.data as { code?: string }).code === "LORE_PATTERN_SLOW"),
    ).toHaveLength(1);
  });

  it("says which entries there is no room for", async () => {
    const app = await connected(undefined, { patternWorker });
    const long = (name: string) => ({
      ...entry(name, [], { constant: true }),
      content: `${name} `.repeat(2_500),
    });
    await app.engine.request("lorebooks.save", world([long("river"), long("forest")]));
    const chatId = await tale(app.engine, "Mara");
    await say(app.engine, chatId, "Hi");
    const { books } = await app.engine.request("lore.inUse", { chatId });
    const sent = books[0]?.entries.filter(({ isLeftOut }) => !isLeftOut) ?? [];
    expect(sent).toHaveLength(1);
    for (const { name, isLeftOut } of books[0]?.entries ?? []) {
      expect(lastPrompt(app).includes(`${name} ${name}`)).toBe(!isLeftOut);
    }
  });

  it("keeps the choices made in the old addon when a backup is restored", async () => {
    const first = await connected();
    await first.platform.db.batch("main", [
      { sql: "DELETE FROM settings WHERE key IN ('loreIsOn', 'loreDepth')" },
      {
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, isBundled, isEnabled, createdAt, updatedAt)
              VALUES ('thelazyinn.lorebooks', 'Lorebooks', '0.1.0', '{}', '{}', 1, 0, 1, 1)`,
      },
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt)
              VALUES ('thelazyinn.lorebooks', 'kv', '$settings', '{"scanDepth":9}', 1)`,
      },
    ]);
    const { content } = await first.engine.request("backup.create");
    const { dir, engine } = await setup(undefined, first.ai, {
      sandbox: testSandbox(),
      bundledAddons: [],
    });
    const { id } = await engine.request("backup.inspect", { file: content as Blob });
    expect((await engine.request("backup.restore", { id })).status).toBe("ready");
    expect(dir).not.toBe(first.dir);
    expect(await engine.request("settings.get")).toMatchObject({ loreIsOn: false, loreDepth: 9 });
    expect(await engine.request("addons.list")).toEqual([]);
  });

  it("keeps the choices made in the old addon, then removes it", async () => {
    const first = await connected();
    const { dir, platform } = first;
    const chatId = await tale(first.engine, "Mara");
    await platform.db.batch("main", [
      { sql: "DELETE FROM settings WHERE key IN ('loreIsOn', 'loreDepth', 'loreWholeWords')" },
      {
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, isBundled, isEnabled, createdAt, updatedAt)
              VALUES ('thelazyinn.lorebooks', 'Lorebooks', '0.1.0', '{}', '{}', 1, 0, 1, 1)`,
      },
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt)
              VALUES ('thelazyinn.lorebooks', 'kv', '$settings', '{"scanDepth":9,"wholeWord":false}', 1)`,
      },
      {
        sql: `INSERT INTO chat_addons (chatId, addonId, isEnabled, settingsJson, updatedAt)
              VALUES (?, 'thelazyinn.lorebooks', 0, '{}', 1)`,
        params: [chatId],
      },
    ]);
    await platform.close();
    const { engine } = await setup(dir, first.ai, { sandbox: testSandbox(), bundledAddons: [] });
    const settings = await engine.request("settings.get");
    expect(settings).toMatchObject({ loreIsOn: false, loreDepth: 9, loreWholeWords: false });
    expect(await engine.request("addons.list")).toEqual([]);
    await engine.request("settings.set", { loreIsOn: true });
    expect(await engine.request("lore.inUse", { chatId })).toMatchObject({
      isOn: true,
      isOnHere: false,
    });
  });
});

const tavern = {
  prompts: [
    {
      identifier: "main",
      name: "Main",
      system_prompt: true,
      content: "Be {{char}}. {{random::a}}",
    },
    { identifier: "style", name: "Style", content: "Be brief." },
    { identifier: "chatHistory", marker: true },
  ],
  prompt_order: [
    {
      character_id: 100001,
      order: [
        { identifier: "main", enabled: true },
        { identifier: "style", enabled: true },
        { identifier: "chatHistory", enabled: true },
      ],
    },
  ],
};
const file = (value: unknown) => ({
  name: "my-style.json",
  content: new Blob([JSON.stringify(value)], { type: "application/json" }),
});

describe("presets made for other apps", () => {
  it("are converted when imported, and say what was lost", async () => {
    const { engine } = await connected();
    const item = await engine.request("library.import", { file: file(tavern) });
    expect(item).toMatchObject({ kind: "presets", name: "my style" });
    expect(item.notes?.map((note) => note.text).join(" ")).toContain("random");
    const { preset } = await engine.request("presets.get", { id: item.id });
    expect(JSON.stringify(preset)).toContain("Be brief.");
  });

  it("can be tidied by the AI into a copy, which must pass the same check", async () => {
    const { engine, ai } = await connected();
    const { id } = await engine.request("library.import", { file: file(tavern) });
    const { preset } = await engine.request("presets.get", { id });
    ai.next(
      ["Sorry."],
      [`Here: ${JSON.stringify({ ...preset, sections: "no" })}`],
      [JSON.stringify({ ...preset, description: "Tidied" })],
    );
    const made = await engine.request("presets.tidy", { id, name: "my style (copy)" });
    expect(made.id).not.toBe(id);
    const copy = await engine.request("presets.get", { id: made.id });
    expect(copy.preset).toMatchObject({ name: "my style (copy)", description: "Tidied" });
    expect(JSON.stringify(ai.requests.at(-1)?.body.messages)).toContain("sections");

    const shortened = [JSON.stringify(preset).replaceAll("Be brief.", "Be short.")];
    ai.next(shortened, shortened, shortened);
    await expect(engine.request("presets.tidy", { id, name: "x" })).rejects.toMatchObject({
      code: "BAD_ANSWER",
    });
    expect(JSON.stringify(ai.requests.at(-1)?.body.messages)).toContain("Left out or changed");

    ai.next(["No."], ["No."], ["No."]);
    await expect(engine.request("presets.tidy", { id, name: "x" })).rejects.toMatchObject({
      code: "BAD_ANSWER",
    });
    expect((await engine.request("presets.get", { id })).preset).toEqual(preset);
  });
});
