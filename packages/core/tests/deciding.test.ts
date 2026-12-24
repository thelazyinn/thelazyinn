import type { ChatMessage, PresetControlValues, PresetV1 } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { mentionsUnder18 } from "../src/engine/adults.js";
import { readChoice } from "../src/engine/decide.js";
import { assemblePrompt, type Engine, HEARTHSIDE_DEFAULT_PRESET } from "../src/index.js";
import { connected, ended, person, say, tale } from "./engine-setup.js";
import oldPreset from "./fixtures/default-preset-0.4.json" with { type: "json" };

const textOf = (content: unknown) =>
  typeof content === "string" ? content : JSON.stringify(content);

/** A connection that looks like OpenRouter, answered by the stand-in service. */
async function withDecisions() {
  const s = await connected();
  const send = s.platform.streamFetch;
  s.platform.streamFetch = (request) =>
    send({ ...request, url: request.url.replace("https://openrouter.ai/api/v1", s.ai.url) });
  const { id: connectionId } = await s.engine.request("connections.save", {
    name: "Router",
    protocol: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    usesKey: false,
  });
  await s.engine.request("settings.set", {
    decisionModel: { connectionId, modelId: "t/chooser" },
  });
  return s;
}

const settled = async (engine: Engine, id: string) => {
  await expect
    .poll(async () => (await engine.request("chats.open", { id })).setup?.status ?? "none", {
      timeout: 5_000,
    })
    .not.toBe("running");
  return engine.request("chats.open", { id });
};

async function start(engine: Engine, more: Record<string, unknown> = {}, name = "Mara") {
  const { id } = await engine.request(
    "characters.save",
    person(name, { greetings: ["The lamp went out."], ...more }),
  );
  return (await engine.request("chats.create", { characterIds: [id] })).id;
}

describe("reading a choice", () => {
  const cast = ["Ann", "Anna", "Anna Lee", "Bo"];
  it.each([
    ["Anna", "Anna"],
    ["**Ann**.", "Ann"],
    ['"Anna Lee"', "Anna Lee"],
    ["Next up is Anna.", "Anna"],
    ["I think Anna Lee should answer", "Anna Lee"],
    ["Hannah", undefined],
    ["Bo or Ann", undefined],
    ["", undefined],
  ])("%j means %j", (said, meant) => {
    expect(readChoice(said, cast)).toBe(meant);
  });

  it.each([
    [["👍", "👎"], "👎", "👎"],
    [["👍", "👎"], "", undefined],
    [["👍", "👎"], "I can't tell.", undefined],
    [["+", "-"], " -", "-"],
    [["C", "C++"], "C++", "C++"],
    [["C", "C++"], "It is C++.", undefined],
    [["का", "की"], "की", "की"],
  ])("%j answered with %j means %j", (options, said, meant) => {
    expect(readChoice(said, options)).toBe(meant);
  });
});

describe("choosing who speaks", () => {
  const speakerOf = async (engine: Engine, chatId: string) => {
    const open = await engine.request("chats.open", { id: chatId });
    const last = open.messages.at(-1);
    return open.cast.find((one) => one.id === last?.participantId)?.name;
  };

  it("never reads Anna as Ann", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Ann", "Anna", "Bo");
    ai.next(["Anna"], ["Hello."]);
    await say(engine, chatId, "Who is there?");
    expect(await speakerOf(engine, chatId)).toBe("Anna");
  });

  it("asks the decision model, and logs what it cost", async () => {
    const { engine, ai } = await withDecisions();
    const chatId = await tale(engine, "Mara", "Tobin", "Wren");
    ai.decide({ speaker: { type: "choice", choice: "Wren", confidence: 0.9 } });
    await say(engine, chatId, "Who is there?");
    expect(await speakerOf(engine, chatId)).toBe("Wren");
    expect(ai.requests).toHaveLength(2);
    expect(Object.keys(ai.requests[0]?.body.questions?.speaker?.criteria ?? {})).toEqual([
      "Mara",
      "Tobin",
      "Wren",
    ]);
    const usage = await engine.request("usage.summary", { since: 0 });
    expect(usage.total?.costUsd).toBeCloseTo(0.00002);
  });

  it("goes to the helper model when the decision model fails", async () => {
    const { engine, ai } = await withDecisions();
    const chatId = await tale(engine, "Mara", "Tobin", "Wren");
    ai.decide({}, 500);
    ai.next(["Tobin"], ["Hello."]);
    await say(engine, chatId, "Who is there?");
    expect(await speakerOf(engine, chatId)).toBe("Tobin");
  });

  it("goes on with the next in turn when neither answers", async () => {
    const { engine, ai, events } = await withDecisions();
    const chatId = await tale(engine, "Mara", "Tobin", "Wren");
    ai.decide({}, 500);
    ai.next({ status: 400, body: "{}" }, ["Hello."]);
    await say(engine, chatId, "Who is there?");
    expect(await speakerOf(engine, chatId)).toBe("Tobin");
    expect(events.map((one) => (one.data as { code?: string }).code)).toContain("SPEAKER_FALLBACK");
  });
});

describe("the default preset", () => {
  const build = (
    preset: PresetV1,
    controlValues: PresetControlValues,
    isMatureAllowed = false,
    branchMessages: ChatMessage[] = [],
  ) =>
    assemblePrompt({
      preset,
      controlValues,
      activeSpeaker: { participantId: "a", name: "Lyra", description: "A keeper of maps." },
      activeUser: { name: "Rowan", description: "A traveller." },
      chat: {
        id: "c",
        title: "Maps",
        participants: [
          {
            id: "u",
            chatId: "c",
            kind: "human",
            role: "player",
            name: "Rowan",
            turnOrder: 0,
            isMuted: false,
          },
          {
            id: "a",
            chatId: "c",
            kind: "ai",
            role: "npc",
            name: "Lyra",
            turnOrder: 1,
            isMuted: false,
          },
        ],
      },
      branchMessages,
      hasTools: false,
      isMatureAllowed,
    }).messages.map(({ role, content }) => ({ role, content }));

  const old = oldPreset as unknown as PresetV1;
  const saved: PresetControlValues[] = [{}, { authorsNote: "It rains.", styleCues: ["noir"] }];
  for (const section of old.sections) {
    for (const control of section.controls) {
      if (control.type === "checklist") saved.push({ [control.id]: [] });
      if (!("options" in control)) continue;
      for (const { value } of control.options) {
        saved.push({ [control.id]: control.type === "checklist" ? [value] : value });
      }
    }
  }

  it("still knows every choice saved by version 0.4", () => {
    expect(saved.length).toBeGreaterThan(15);
    const now = new Map(
      HEARTHSIDE_DEFAULT_PRESET.sections.flatMap((s) => s.controls).map((c) => [c.id, c]),
    );
    for (const control of old.sections.flatMap((s) => s.controls)) {
      expect(now.get(control.id)).toMatchObject({
        type: control.type,
        defaultValue: control.defaultValue,
      });
    }
    for (const values of saved) {
      expect(() => build(HEARTHSIDE_DEFAULT_PRESET, values, true)).not.toThrow();
    }
  });

  it("says how to write after the story, with the length last", () => {
    const messages = [1, 2, 3].map((n) => ({
      id: `m${n}`,
      chatId: "c",
      parentMessageId: null,
      senderParticipantId: n % 2 ? "a" : "u",
      role: n % 2 ? ("assistant" as const) : ("user" as const),
      text: `Message ${n}`,
      createdAt: n,
    }));
    const control = HEARTHSIDE_DEFAULT_PRESET.sections
      .flatMap((s) => s.controls)
      .find((c) => c.id === "responseLength");
    if (!control || !("options" in control)) throw new Error("No reply length");
    for (const { value } of control.options) {
      const sent = build(HEARTHSIDE_DEFAULT_PRESET, { responseLength: value }, false, messages);
      expect(sent.at(-2)?.content).toContain("Message 3");
      expect(sent.at(-1)?.content.split("\n\n").at(-1)).toMatch(/^Length: /);
      expect(JSON.stringify(sent.slice(0, -1))).not.toContain("Length: ");
    }
  });

  it("puts every new choice into the prompt", () => {
    const known = new Set(old.sections.flatMap((section) => section.controls.map((c) => c.id)));
    const plain = JSON.stringify(build(HEARTHSIDE_DEFAULT_PRESET, {}));
    for (const control of HEARTHSIDE_DEFAULT_PRESET.sections.flatMap((s) => s.controls)) {
      if (known.has(control.id)) continue;
      const nsfw: PresetControlValues = control.id.startsWith("nsfw") ? { nsfw: true } : {};
      const values =
        "options" in control
          ? control.options.map((option) => option.value).filter((v) => v !== control.defaultValue)
          : [control.type === "toggle" ? true : "Spanish"];
      for (const value of values) {
        const sent = JSON.stringify(
          build(HEARTHSIDE_DEFAULT_PRESET, { ...nsfw, [control.id]: value }, true),
        );
        const bare = JSON.stringify(build(HEARTHSIDE_DEFAULT_PRESET, nsfw, true));
        expect(sent, `${control.id}: ${value}`).not.toBe(control.id === "nsfw" ? plain : bare);
        expect(sent).not.toContain("{{");
      }
    }
  });

  it("adds nothing of the NSFW section while mature content is off", () => {
    const on = { nsfw: true, nsfwDetail: "explicit", nsfwPace: "earned", nsfwLimits: "x" };
    expect(build(HEARTHSIDE_DEFAULT_PRESET, on)).toEqual(build(HEARTHSIDE_DEFAULT_PRESET, {}));
  });
});

describe("who might be under 18", () => {
  it.each([
    ["Age: 16", true],
    ["A sixteen-year-old thief", true],
    ["17yo, reckless", true],
    ["A high school student who paints", true],
    ["Tags: loli", true],
    ["She was orphaned when she was 10 years old.", true],
    ["Age: 31. She was orphaned when she was 10 years old.", false],
    ["**Age:** 27", false],
    ["Aged twenty-five, a baker", false],
    ["A 3000 year old dragon", false],
    ["As a 16-year-old student, Mia lives with her 40-year-old father.", true],
    ["Mia, at 16 years old, looks up to Tom, 30 years old.", true],
    ["Mia is 16.", true],
    ["Sarah just turned 17.", true],
    ["Mia (17F)", true],
    ["Mia (16), a baker's daughter", true],
    ["Age: 31. She left home before she turned 16.", false],
    ["The inn is 12 miles from town. She is 5'4\" and 28.", false],
    ["The rooms (17) and beds (20m) are listed below", false],
    ["A keeper of maps who has run the inn for 12 years", false],
    ["Mia, 16, lives next door", true],
    ["a girl of 14", true],
    ["a boy of ten", true],
    ["16 | female", true],
    ["Sex: F, 16", true],
    ["Male, 17", true],
    ["a teen girl", true],
    ["Teen", true],
    ["A sophomore in high school", true],
    ["She is in high school", true],
    ["A quiet 10th grader", true],
    ["19 years old. Her daughter Ann, 9, waits", true],
    ["Mara, 34, a baker", false],
    ["Age: 28. They met in high school.", false],
    ["Age: 30. Height: 5'11, male", false],
    ["Age: 30. Female, 5'4", false],
    ["Age: 30. I'm 5 feet tall", false],
    ["Male, 5 ft 11", false],
    ["The daughter of two bakers", false],
    ["Teaches history at a high school", false],
    ["Male, from the 17th century", false],
  ])("%j → %j", (text, expected) => {
    expect(mentionsUnder18(text)).toBe(expected);
  });

  it("doesn't slow down on a card made to stall it", () => {
    const started = performance.now();
    expect(mentionsUnder18(`age${" ".repeat(60_000)}x`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("reads Looks too, where the app itself asks for an age", async () => {
    const { engine } = await connected();
    await engine.request("settings.set", { showMatureContent: true });
    const { id: characterId } = await engine.request("characters.save", {
      ...person("Mara"),
      looks: "16 years old, slim, brown hair",
    });
    const { id } = await engine.request("chats.create", { characterIds: [characterId] });
    const { mature } = await engine.request("presets.layered", { chatId: id });
    expect(mature.under18).toEqual(["Mara"]);
  });

  it.each([
    ["name", { name: "Mia (16)" }],
    ["nickname", { nickname: "Mia, 16" }],
    ["closing instructions", { postHistoryInstructions: "Mia is 16." }],
    ["creator's notes", { creatorNotes: "Mia is 16." }],
  ])("reads the card's %s", async (_, fields) => {
    const { engine } = await connected();
    await engine.request("settings.set", { showMatureContent: true });
    const { id: characterId } = await engine.request("characters.save", {
      ...person("Mara"),
      ...fields,
    });
    const { id } = await engine.request("chats.create", { characterIds: [characterId] });
    const { mature } = await engine.request("presets.layered", { chatId: id });
    expect(mature.under18).toHaveLength(1);
  });

  it("reads the lorebook that came with the card", async () => {
    const { engine } = await connected();
    await engine.request("settings.set", { showMatureContent: true });
    const card = {
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "Mara",
        description: "Age: 30.",
        first_mes: "Hello",
        character_book: { entries: [{ keys: ["Ann"], content: "Ann is 9.", enabled: true }] },
      },
    };
    const item = await engine.request("library.import", {
      file: { name: "mara.json", content: new Blob([JSON.stringify(card)]) },
    });
    const { id } = await engine.request("chats.create", { characterIds: [item.id] });
    const { mature } = await engine.request("presets.layered", { chatId: id });
    expect(mature.under18).toEqual(["Mara"]);
  });

  const lastSystem = (requests: { body: { messages: { content: unknown }[] } }[]) =>
    requests
      .at(-1)
      ?.body.messages.map((message) => textOf(message.content))
      .join("\n") ?? "";

  it("keeps sexual scenes off for the whole story, whatever is set", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { showMatureContent: true });
    for (const [description, isSent] of [
      ["Age: 30. A baker.", true],
      ["Age: 16. A baker.", false],
    ] as const) {
      const id = await start(engine, { description });
      await engine.request("chats.update", { id, presetValues: { nsfw: true } });
      await say(engine, id, "Hello");
      expect(lastSystem(ai.requests).includes("Sexual scenes")).toBe(isSent);
      const { mature } = await engine.request("presets.layered", { chatId: id });
      expect(mature).toEqual({ isOn: true, under18: isSent ? [] : ["Mara"] });
    }
    await engine.request("settings.set", { showMatureContent: false });
    const id = await start(engine, { description: "Age: 30." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    await say(engine, id, "Hello");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
  });

  it("lets the decision model read a card once, until it changes", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { showMatureContent: true });
    const id = await start(engine, { description: "Still sits her exams at Saint Orla's." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    const mature = async () =>
      (await engine.request("presets.layered", { chatId: id })).mature.under18;
    expect(await mature()).toEqual([]);
    ai.decide({ someone: { type: "choice", choice: "under18", confidence: 0.9 } });
    await say(engine, id, "Hello");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
    expect(await mature()).toEqual(["Mara"]);
    const asked = () => ai.requests.filter(({ body }) => body.questions?.someone).length;
    expect(asked()).toBe(1);
    await say(engine, id, "And now?");
    expect(asked()).toBe(1);

    const [character] = await engine.request("characters.list", undefined);
    if (!character) throw new Error("No character");
    await engine.request("characters.save", {
      ...person("Mara", { description: "Teaches at Saint Orla's." }),
      id: character.id,
    });
    ai.decide({ someone: { type: "choice", choice: "adults", confidence: 0.9 } });
    await say(engine, id, "Hello again");
    expect(asked()).toBe(2);
    expect(lastSystem(ai.requests)).toContain("Sexual scenes");
  });

  it("still replies when the model can't say, and goes by the plain check", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { showMatureContent: true });
    const id = await start(engine, { description: "Age: 30. A baker." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    ai.decide({}, 500);
    ai.next(["Hello."]);
    expect((await say(engine, id, "Hi")).status).toBe("complete");
    expect(lastSystem(ai.requests)).toContain("Sexual scenes");
  });
});

describe("setting up a new story", () => {
  const yes = { type: "choice", choice: "yes", confidence: 0.95 };

  it("chooses from the card once, and shows, keeps and undoes it", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { setUpStories: true });
    ai.decide({
      genre: { choice: "horror", confidence: 0.9 },
      mood: { choice: "dark", confidence: 0.3 },
      pace: { choice: "natural", confidence: 0.9 },
      realism: { choice: "made-up", confidence: 0.9 },
      violence: { choice: "vivid", confidence: 0.99 },
      nsfw: yes,
      everyoneIsAdult: yes,
    });
    const id = await start(engine, {
      description: "Something lives in the well.",
      tags: ["eerie"],
    });
    const open = await settled(engine, id);
    expect(open.setup).toEqual({
      status: "done",
      choices: [{ id: "genre", label: "Genre", value: "horror", text: "Horror" }],
    });
    expect(open.presetValues).toEqual({ genre: "horror" });
    const asked = ai.requests[0]?.body;
    expect(asked?.state).toContain("Something lives in the well.");
    expect(asked?.state).toContain("eerie");
    expect(asked?.state).toContain("The lamp went out.");
    expect(Object.keys(asked?.questions ?? {})).not.toContain("nsfw");
    expect(Object.keys(asked?.questions?.violence?.criteria ?? {})).not.toContain("vivid");

    await say(engine, id, "Hello");
    expect(ai.requests).toHaveLength(2);
    expect(JSON.stringify(ai.requests[1]?.body.messages)).toContain("This is a horror story.");

    await engine.request("chats.undoSetup", { id });
    const after = await engine.request("chats.open", { id });
    expect(after.setup).toBeNull();
    expect(after.presetValues).toEqual({});
  });

  it("lets a reply be stopped while the story is still being set up", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { setUpStories: true });
    ai.next({ text: ["genre: horror"], hold: true });
    const id = await start(engine, { description: "A baker." });
    await expect.poll(() => ai.requests.length).toBe(1);
    const done = ended(engine, id);
    await engine.request("turn.send", { chatId: id, text: "Hello" });
    await engine.request("turn.stop", { chatId: id });
    await done;
    expect(ai.requests).toHaveLength(1);
    ai.letGo();
  });

  it("never changes a control the person set", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { setUpStories: true });
    await engine.request("presets.saveDefaults", {
      id: HEARTHSIDE_DEFAULT_PRESET.id,
      values: { genre: "comedy" },
    });
    ai.decide({ genre: { choice: "horror" }, mood: { choice: "dark" } });
    const open = await settled(engine, await start(engine));
    expect(ai.requests[0]?.body.questions).not.toHaveProperty("genre");
    expect(open.presetValues).toEqual({ mood: "dark" });
  });

  it("turns NSFW on only when the card asks for it and everyone is clearly an adult", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { setUpStories: true, showMatureContent: true });
    const run = async (description: string, answers: Record<string, unknown>) => {
      ai.decide(answers);
      return (await settled(engine, await start(engine, { description }))).presetValues;
    };
    expect(await run("Age: 30.", { nsfw: yes, everyoneIsAdult: yes })).toEqual({ nsfw: true });
    expect(await run("A baker.", { nsfw: yes })).toEqual({});
    expect(await run("A baker.", { nsfw: yes, everyoneIsAdult: { choice: "unclear" } })).toEqual(
      {},
    );
    expect(
      await run("A baker.", { nsfw: yes, everyoneIsAdult: { choice: "yes", confidence: 0.6 } }),
    ).toEqual({});
    expect(await run("Age: 16.", { nsfw: yes, everyoneIsAdult: yes })).toEqual({});
    expect(ai.requests.at(-1)?.body.questions).not.toHaveProperty("nsfw");
  });

  it("uses the helper model when there is no decision model", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { setUpStories: true });
    ai.next(["genre: cosy\n- **mood**: warm\npace: whatever fits\nnonsense"]);
    const open = await settled(engine, await start(engine));
    expect(open.presetValues).toEqual({ genre: "cosy", mood: "warm" });
  });

  it("starts with the usual settings when nothing answers", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { setUpStories: true });
    ai.next({ status: 400, body: "{}" }, ["Hello."]);
    const id = await start(engine);
    const open = await settled(engine, id);
    expect(open.setup).toEqual({ status: "failed" });
    expect(open.presetValues).toEqual({});
    expect((await say(engine, id, "Hi")).status).toBe("complete");
  });

  it("asks nothing when it is off, or another preset is in use", async () => {
    const { engine, ai } = await connected();
    expect((await engine.request("chats.open", { id: await start(engine) })).setup).toBeNull();
    const { id: defaultPresetId } = await engine.request("presets.save", {
      preset: { ...HEARTHSIDE_DEFAULT_PRESET, id: "mine", name: "Mine" },
    });
    await engine.request("settings.set", { setUpStories: true, defaultPresetId });
    expect((await engine.request("chats.open", { id: await start(engine) })).setup).toBeNull();
    expect(ai.requests).toHaveLength(0);
  });
});
