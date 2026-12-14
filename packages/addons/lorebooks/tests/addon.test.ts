import type { Lorebook } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createFakeInn, createStory } from "../../test-inn.js";
import addon from "../src/index.js";

const world: Lorebook = {
  id: "w",
  name: "World",
  description: "",
  isGlobal: true,
  isEnabled: true,
  scanDepth: null,
  tokenBudget: null,
  recursiveScanning: false,
  chatIds: [],
  characterIds: [],
  entries: [
    {
      name: "Dragon",
      content: "Dragons sleep.",
      keys: ["dragon"],
      isEnabled: true,
      rules: {},
      priority: 0,
    },
    {
      name: "Law",
      content: "Magic costs.",
      keys: [],
      isEnabled: true,
      rules: { constant: true },
      priority: 0,
    },
  ],
};

async function start(lorebooks: readonly Lorebook[] = [world], settings = {}) {
  const fake = createFakeInn({ lorebooks, settings });
  await addon.register(fake.inn);
  return fake;
}

describe("lorebooks addon", () => {
  it("adds matching entries to the prompt", async () => {
    const fake = await start();
    const found = await fake.inject(createStory({ messages: ["a dragon appears"] }));
    expect(found.map((i) => i.content)).toEqual(["Dragons sleep.", "Magic costs."]);
    const quiet = await fake.inject(createStory({ messages: ["hello"] }));
    expect(quiet.map((i) => i.content)).toEqual(["Magic costs."]);
  });

  it("adds nothing without lorebooks", async () => {
    const fake = await start([]);
    expect(await fake.inject(createStory({ messages: ["dragon"] }))).toEqual([]);
  });

  it("follows the settings", async () => {
    const fake = await start([world], { scanDepth: 1 });
    const story = createStory({ messages: ["dragon", "nothing"] });
    expect((await fake.inject(story)).map((i) => i.content)).toEqual(["Magic costs."]);
    fake.settings.scanDepth = 2;
    expect(await fake.inject(story)).toHaveLength(2);
  });

  it("loads each story's books once, until they change", async () => {
    const fake = await start();
    const story = createStory({ messages: ["dragon"] });
    await fake.inject(story);
    await fake.inject(story);
    await fake.panel("lore").render(story);
    expect(fake.forStoryCalls).toEqual(["chat-1"]);
    await fake.inject(createStory({ chatId: "chat-2" }));
    expect(fake.forStoryCalls).toEqual(["chat-1", "chat-2"]);
    fake.emit("lorebooks:changed", {});
    await fake.inject(story);
    expect(fake.forStoryCalls).toEqual(["chat-1", "chat-2", "chat-1"]);
    expect(fake.refreshes).toBe(1);
  });

  it("shows which entries are in use and why", async () => {
    const fake = await start();
    const panel = fake.panel("lore");
    expect(await panel.render(null)).toMatchObject({ type: "text" });
    const view = await panel.render(createStory({ messages: ["a dragon"] }));
    expect(JSON.stringify(view)).toContain('Matched \\"dragon\\"');
    expect(JSON.stringify(view)).toContain("Always on");
    expect(JSON.stringify(view)).toContain("2 notes are in use");
  });

  it("says so when there is nothing to show", async () => {
    const none = await start([]);
    expect(JSON.stringify(await none.panel("lore").render(createStory()))).toContain(
      "No lorebooks",
    );
    const off = await start([{ ...world, isEnabled: false }]);
    expect(JSON.stringify(await off.panel("lore").render(createStory()))).toContain("turned off");
  });

  it("offers the two settings", async () => {
    const fake = await start();
    expect(fake.settingsFields.map((field) => field.name)).toEqual(["scanDepth", "wholeWord"]);
  });
});
