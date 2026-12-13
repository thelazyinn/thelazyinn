import type { JsonObject } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createFakeInn, createStory } from "../../test-inn.js";
import manifest from "../manifest.json" with { type: "json" };
import addon from "../src/index.js";

async function start(settings = {}) {
  const fake = createFakeInn({ settings });
  await addon.register(fake.inn);
  return fake;
}

describe("rpg-tools registration", () => {
  it("registers the three tools, two commands, a card and a panel", async () => {
    const fake = await start();
    expect(fake.tools.map((tool) => tool.name)).toEqual([
      "roll_dice",
      "update_tracker",
      "modify_inventory",
    ]);
    expect(fake.commands.map((command) => command.name)).toEqual(["roll", "track"]);
    expect(fake.cards[0]?.place).toBe("composer.above");
    expect(fake.panels).toHaveLength(1);
    expect(fake.settingsFields[0]?.name).toBe("aiTools");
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
      const result = await tool.execute(args, story);
      expect(result.isError).toBe(true);
    }
  });

  it("roll_dice returns text and a view", async () => {
    const fake = await start();
    const result = await fake
      .tool("roll_dice")
      .execute({ notation: "2d6+3", reason: "Climb" }, createStory());
    expect(result.isError).toBeUndefined();
    expect(result.text).toMatch(/^Climb: 2d6\+3: .* = \d+$/);
    expect(result.view?.type).toBe("column");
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
      expect((await tool.execute(args, story)).isError).toBe(true);
    }
    expect(story.state.get()).toBeUndefined();
  });

  it("update_tracker sets then adds, saves state and shows a meter", async () => {
    const fake = await start();
    const story = createStory();
    const tool = fake.tool("update_tracker");
    const first = await tool.execute({ character: "Mira", meter: "HP", set: 12, max: 20 }, story);
    expect(first.view).toMatchObject({ type: "meter", value: 12, max: 20 });
    const second = await tool.execute({ character: "Mira", meter: "HP", add: -5 }, story);
    expect(second.text).toBe("Mira: HP 7/20 (-5)");
    const note = await tool.execute({ character: "Mira", note: "Mood", text: "wary" }, story);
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
      expect((await tool.execute(args, story)).isError).toBe(true);
    }
    const added = await tool.execute(
      { character: "Mira", item: "Rope", action: "add", count: 2 },
      story,
    );
    expect(added.text).toBe("Mira: +2 Rope (now 2)");
    expect(added.view?.type).toBe("badge");
    await tool.execute({ character: "Mira", item: "Rope", action: "remove" }, story);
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

  it("ignores state with the wrong shape", async () => {
    const fake = await start();
    expect(await fake.inject(createStory({ state: { characters: "oops" } }))).toEqual([]);
    expect(await fake.card("trackers").render(createStory({ state: 5 }))).toBeNull();
  });

  it("shows a card only when there are meters", async () => {
    const fake = await start();
    const card = fake.card("trackers");
    expect(await card.render(createStory())).toBeNull();
    const withMeter = createStory({
      state: {
        characters: [
          { name: "Mira", meters: [{ name: "HP", value: 3, max: 10 }], facts: [], items: [] },
        ],
      },
    });
    expect(await card.render(withMeter)).toMatchObject({ type: "column" });
  });
});

describe("panel", () => {
  it("asks for a story first", async () => {
    const fake = await start();
    expect(await fake.panel("trackers").render(null)).toMatchObject({ type: "text" });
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
