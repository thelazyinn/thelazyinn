import type { JsonObject, ToolRun } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createFakeInn, createStory } from "../../test-inn.js";
import manifest from "../manifest.json" with { type: "json" };
import addon from "../src/index.js";

const fakeRun: ToolRun = {
  id: "call-1",
  addonId: "thelazyinn.rpg-tools",
  tool: "test",
  args: {},
  status: "running",
  isHidden: false,
  report: () => {},
};

async function start(settings = {}) {
  const fake = createFakeInn({ settings });
  await addon.register(fake.inn);
  return fake;
}

describe("rpg-tools registration", () => {
  it("registers the three tools, two commands, tray button and windows", async () => {
    const fake = await start();
    expect(fake.tools.map((tool) => tool.name)).toEqual([
      "roll_dice",
      "update_tracker",
      "modify_inventory",
    ]);
    expect(fake.commands.map((command) => command.name)).toEqual(["roll", "track"]);
    expect(fake.parts).toEqual([]);
    expect(fake.buttons.map((b) => [b.id, b.place])).toEqual([["trackers", "tray"]]);
    expect(fake.panels.map((p) => p.id)).toEqual(["trackers", "dice"]);
    expect(fake.settingsFields[0]?.name).toBe("aiTools");
    expect(manifest.stateVersion).toBe(2);
  });

  it("lists every tool in the manifest", async () => {
    const fake = await start();
    expect(manifest.tools.map((tool) => tool.name)).toEqual(fake.tools.map((tool) => tool.name));
    expect(manifest.permissions).toEqual(["prompt"]);
  });

  it("turns the tools off with the setting", async () => {
    const fake = await start({ aiTools: false });
    const story = createStory();
    for (const tool of fake.tools) expect(await tool.isEnabled?.(story)).toBe(false);
    const on = await start({ aiTools: true });
    for (const tool of on.tools) expect(await tool.isEnabled?.(story)).toBe(true);
  });
});

describe("tools", () => {
  it("roll_dice refuses bad input without throwing", async () => {
    const fake = await start();
    const story = createStory();
    const tool = fake.tool("roll_dice");
    const badCalls: JsonObject[] = [
      {},
      { notation: 5 },
      { notation: "nope" },
      { notation: "d20", mode: "wild" },
      { notation: "2d6", mode: "advantage" },
    ];
    for (const args of badCalls) {
      const result = await tool.execute(args, story, fakeRun);
      expect(result.isError).toBe(true);
    }
  });

  it("roll_dice returns text and data", async () => {
    const fake = await start();
    const result = await fake
      .tool("roll_dice")
      .execute({ notation: "2d6+3", reason: "Climb" }, createStory(), fakeRun);
    expect(result.isError).toBeUndefined();
    expect(result.text).toMatch(/^Climb: 2d6\+3: .* = \d+$/);
    expect(result.data).toMatchObject({ total: expect.any(Number) });
  });

  it("roll_dice draws its result in the chat, outside the app's own pill", async () => {
    const fake = await start();
    const tool = fake.tool("roll_dice");
    const args = { notation: "2d6+3", reason: "Climb" };
    const result = await tool.execute(args, createStory(), fakeRun);
    const display = tool.display;
    if (typeof display !== "object") throw new Error("roll_dice has no display");
    const view = await display.render({
      id: "1",
      addonId: manifest.id,
      tool: "roll_dice",
      args,
      status: "done",
      isHidden: false,
      result: { text: result.text, ...(result.data !== undefined && { data: result.data }) },
    });
    const shown = JSON.stringify(view);
    const data = result.data as { total: number; line: string };
    expect(shown).toContain(`"text":"${data.total}"`);
    expect(shown).toContain(data.line);
    expect(shown).toContain("Climb");
  });

  it("update_tracker refuses bad input and keeps state", async () => {
    const fake = await start();
    const story = createStory();
    const tool = fake.tool("update_tracker");
    const badCalls: JsonObject[] = [
      {},
      { character: "Mira" },
      { character: "Mira", meter: "HP" },
      { character: "Mira", meter: "HP", add: "x" },
      { meter: "HP", set: 1 },
    ];
    for (const args of badCalls) {
      expect((await tool.execute(args, story, fakeRun)).isError).toBe(true);
    }
    expect(story.state.get()).toBeUndefined();
  });

  it("update_tracker sets then adds, saves state and returns data", async () => {
    const fake = await start();
    const story = createStory();
    const tool = fake.tool("update_tracker");
    const first = await tool.execute(
      { character: "Mira", meter: "HP", set: 12, max: 20 },
      story,
      fakeRun,
    );
    expect(first.data).toMatchObject({ meter: { name: "HP", value: 12, max: 20 } });
    const second = await tool.execute({ character: "Mira", meter: "HP", add: -5 }, story, fakeRun);
    expect(second.text).toBe("Mira: HP 7/20 (-5)");
    const note = await tool.execute(
      { character: "Mira", note: "Mood", text: "wary" },
      story,
      fakeRun,
    );
    expect(note.isError).toBeUndefined();
    expect(story.state.get()).toMatchObject({
      characters: [{ name: "Mira", facts: [{ label: "Mood", text: "wary" }] }],
    });
  });

  it("modify_inventory validates and changes counts", async () => {
    const fake = await start();
    const story = createStory();
    const tool = fake.tool("modify_inventory");
    const badCalls: JsonObject[] = [
      {},
      { character: "Mira", item: "Rope", action: "steal" },
      { character: "Mira", item: "Rope", action: "add", count: 0 },
      { character: "Mira", item: "Rope", action: "add", count: 1.5 },
      { character: "Mira", item: "Rope", action: "remove" },
    ];
    for (const args of badCalls) {
      expect((await tool.execute(args, story, fakeRun)).isError).toBe(true);
    }
    const added = await tool.execute(
      { character: "Mira", item: "Rope", action: "add", count: 2 },
      story,
      fakeRun,
    );
    expect(added.text).toBe("Mira: +2 Rope (now 2)");
    expect(added.data).toMatchObject({ text: "Mira: +2 Rope (now 2)" });
    await tool.execute({ character: "Mira", item: "Rope", action: "remove" }, story, fakeRun);
    expect(story.state.get()).toMatchObject({
      characters: [{ items: [{ name: "Rope", count: 1 }] }],
    });
  });
});

describe("commands", () => {
  it("/roll works and explains bad input", async () => {
    const fake = await start();
    const story = createStory();
    const good = await fake.command("roll").execute("d20 adv", story);
    expect(good?.text).toMatch(/^2d20kh1: /);
    expect((await fake.command("roll").execute("", story))?.text).toContain("2d6+3");
    expect((await fake.command("roll").execute("pizza", story))?.view).toBeUndefined();
  });

  it("/track changes state and explains mistakes", async () => {
    const fake = await start();
    const story = createStory({ people: ["Mira"] });
    const track = fake.command("track");
    expect((await track.execute("", story))?.text).toBe("Nothing is being tracked yet.");
    expect((await track.execute("Mira HP", story))?.text).toContain("Try:");
    await track.execute("Mira HP 10/10", story);
    await track.execute("Mira HP -4", story);
    expect((await track.execute("", story))?.text).toBe("Mira: HP 6/10");
    expect((await track.execute("Mira item Rope -1", story))?.text).toBe("Mira only has 0 Rope.");
  });
});

describe("what the story sees", () => {
  it("adds nothing to the prompt until something is tracked", async () => {
    const fake = await start();
    expect(await fake.inject(createStory())).toEqual([]);
  });

  it("adds a short summary after the history", async () => {
    const fake = await start();
    const story = createStory({
      state: {
        characters: [
          { name: "Mira", meters: [{ name: "HP", value: 3, max: 10 }], facts: [], items: [] },
        ],
      },
    });
    const [injection] = await fake.inject(story);
    expect(injection?.anchor).toEqual({ zone: "postHistory" });
    expect(injection?.content).toContain("Mira: HP 3/10");
    expect(injection?.content).toContain("update_tracker");
    const off = await start({ aiTools: false });
    expect((await off.inject(story))[0]?.content).not.toContain("update_tracker");
  });

  it("shows what a tracker or inventory call changed", async () => {
    const fake = await start();
    const story = createStory();
    const shown = async (name: string, args: JsonObject) => {
      const tool = fake.tool(name);
      const result = await tool.execute(args, story, fakeRun);
      if (typeof tool.display !== "object") throw new Error(`${name} has no display`);
      const view = await tool.display.render({
        id: "1",
        addonId: manifest.id,
        tool: name,
        args,
        status: "done",
        isHidden: false,
        result: { text: result.text, ...(result.data !== undefined && { data: result.data }) },
      });
      return view?.type === "text" ? view.text : view;
    };
    const hp = { character: "Maren", meter: "HP" };
    expect(await shown("update_tracker", { ...hp, set: 12, max: 20 })).toBe("❤️ Maren HP 12/20");
    expect(await shown("update_tracker", { ...hp, add: -5 })).toBe("❤️ Maren HP 12 → 7/20");
    expect(await shown("update_tracker", { character: "Maren", meter: "Gold", add: 3 })).toBe(
      "📊 Maren Gold 3",
    );
    expect(await shown("update_tracker", { character: "Maren", note: "Mood", text: "wary" })).toBe(
      "📝 Maren · Mood: wary",
    );
    expect(await shown("update_tracker", { character: "Maren", note: "Mood", text: "" })).toBe(
      "📝 Maren · Mood removed",
    );
    const key = { character: "Maren", item: "rusty key" };
    expect(await shown("modify_inventory", { ...key, action: "add" })).toBe(
      "🎒 Maren · Added: rusty key",
    );
    expect(await shown("modify_inventory", { ...key, action: "add", count: 2 })).toBe(
      "🎒 Maren · Added: 2 × rusty key",
    );
    expect(await shown("modify_inventory", { ...key, action: "remove" })).toBe(
      "🎒 Maren · Removed: rusty key",
    );
    expect(await shown("modify_inventory", { ...key, action: "remove", count: 9 })).toBeNull();
  });

  it("shows a change to a meter whose name was typed untidily", async () => {
    const fake = await start();
    const result = await fake
      .tool("update_tracker")
      .execute({ character: "Maren", meter: "  Hit   Points ", set: 9 }, createStory(), fakeRun);
    expect(result.data).toMatchObject({ meter: { name: "Hit Points", value: 9 } });
  });

  it("shows note calls saved before the note itself was kept", async () => {
    const fake = await start();
    const tool = fake.tool("update_tracker");
    if (typeof tool.display !== "object") throw new Error("update_tracker has no display");
    const view = await tool.display.render({
      id: "1",
      addonId: manifest.id,
      tool: "update_tracker",
      args: {},
      status: "done",
      isHidden: false,
      result: { text: "Maren: Mood is wary", data: { character: "Maren" } },
    });
    expect(view).toEqual({ type: "text", text: "📝 Maren: Mood is wary" });
  });

  it("offers a glance only when something is tracked", async () => {
    const fake = await start();
    const glance = fake.glance("trackers");
    expect(await glance.render(createStory())).toBeNull();
    const withItem = createStory({
      state: {
        characters: [{ name: "Mira", meters: [], facts: [], items: [{ name: "Rope", count: 1 }] }],
      },
    });
    const view = await glance.render(withItem);
    expect(JSON.stringify(view)).toContain("1 item");
    expect(JSON.stringify(view)).toContain("Rope");
    expect(JSON.stringify(view)).toContain('"label":"Edit"');
  });

  it("ignores state with the wrong shape", async () => {
    const fake = await start();
    expect(await fake.inject(createStory({ state: { characters: "oops" } }))).toEqual([]);
    expect(await fake.glance("trackers").render(createStory({ state: 5 }))).toBeNull();
  });
});

describe("sdk 0.3 upgrades, shared hp and dice window", () => {
  it("upgrades v1 tracker state to v2 via onUpgrade", async () => {
    const fake = await start();
    const v1 = {
      characters: [
        { name: "Mira", meters: [{ name: "HP", value: 9, max: 12 }], facts: [], items: [] },
      ],
    };
    expect(fake.upgrade(v1, 1)).toEqual({ version: 2, ...v1 });
  });

  it("shares hp and allows external changes with clamping", async () => {
    const fake = await start();
    const story = createStory({ people: ["Mira"] });
    await fake
      .tool("update_tracker")
      .execute({ character: "Mira", meter: "HP", set: 10, max: 12 }, story, fakeRun);
    expect(fake.sharedFor("hp", story)).toEqual({ Mira: { value: 10, max: 12 } });

    const next = await fake.simulateSharedChange("hp", { character: "Mira", delta: -4 }, story);
    expect(next).toEqual({ Mira: { value: 6, max: 12 } });
    expect(fake.sharedFor("hp", story)).toEqual({ Mira: { value: 6, max: 12 } });
    expect(story.state.get()).toMatchObject({
      version: 2,
      characters: [{ name: "Mira", meters: [{ name: "HP", value: 6, max: 12 }] }],
    });

    const clamped = await fake.simulateSharedChange("hp", { character: "Mira", delta: 99 }, story);
    expect(clamped).toEqual({ Mira: { value: 12, max: 12 } });
    expect(await fake.simulateSharedChange("hp", { delta: "bad" }, story)).toBeUndefined();
  });

  it("opens the dice window and falls back to quiet roll when closed", async () => {
    const fake = await start();
    const story = createStory();
    const fallback = await fake
      .tool("roll_dice")
      .execute({ notation: "d20", reason: "Perception" }, story, fakeRun);
    expect(fake.openedWindows[0]).toMatchObject({
      id: "dice",
      options: { as: "floating" },
    });
    expect(fallback.text).toMatch(/^Perception: /);

    const interactive = createFakeInn({
      openWindow: () => ({ text: "Stealth: 1d20 = 17", data: { total: 17, manual: true } }),
    });
    await addon.register(interactive.inn);
    const chosen = await interactive
      .tool("roll_dice")
      .execute({ notation: "d20", reason: "Stealth" }, story, fakeRun);
    expect(chosen).toEqual({
      text: "Stealth: 1d20 = 17",
      data: { total: 17, manual: true },
    });
  });
});

describe("panel", () => {
  it("asks for a story first", async () => {
    const fake = await start();
    expect(await fake.panel("trackers").render(null, null)).toMatchObject({ type: "text" });
    await fake.panel("trackers").onAction?.({ action: "reset", inputs: {} }, null);
    expect(fake.refreshes).toBe(0);
  });

  it("edits by hand, with + and -, and resets", async () => {
    const fake = await start();
    const story = createStory();
    const panel = fake.panel("trackers");
    const act = (action: string, inputs = {}, value?: { [key: string]: string | number }) =>
      panel.onAction?.({ action, inputs, ...(value ? { value } : {}) }, story);

    await act("setMeter", { who: "Mira", name: "HP", amount: 8, max: 10 });
    await act("meter", {}, { who: "Mira", name: "HP", delta: -1 });
    await act("addItem", { who: "Mira", name: "Rope", amount: "2" });
    await act("item", {}, { who: "Mira", name: "Rope", delta: -1 });
    await act("setNote", { who: "Mira", name: "Mood", text: "calm" });
    expect(story.state.get()).toMatchObject({
      characters: [
        {
          name: "Mira",
          meters: [{ name: "HP", value: 7, max: 10 }],
          items: [{ name: "Rope", count: 1 }],
          facts: [{ label: "Mood", text: "calm" }],
        },
      ],
    });

    await act("addMeter", { who: "Mira", name: "HP" });
    expect(fake.toasts).toEqual(["Type an amount first."]);
    await act("unknown");
    expect(fake.toasts).toHaveLength(2);

    await act("forget", {}, { who: "Mira" });
    expect(story.state.get()).toBeUndefined();
    await act("setMeter", { who: "Mira", name: "HP", amount: 1 });
    await act("reset");
    expect(story.state.get()).toBeUndefined();
    expect(fake.refreshes).toBeGreaterThan(5);
  });
});
