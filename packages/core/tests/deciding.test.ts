import type { ChatMessage, PresetControlValues, PresetV1 } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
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

  describe("when the same person answered first twice in a row", () => {
    const offered = (ai: Awaited<ReturnType<typeof connected>>["ai"]) =>
      Object.keys(ai.requests.at(-2)?.body.questions?.speaker?.criteria ?? {});
    const pick = (choice: string) => ({
      speaker: { type: "choice" as const, choice, confidence: 0.9 },
    });
    async function afterTwo() {
      const s = await withDecisions();
      await s.engine.request("settings.set", { groupReplies: "one" });
      const chatId = await tale(s.engine, "Mara", "Tobin", "Wren");
      for (const text of ["Hello?", "And then?"]) {
        s.ai.decide(pick("Mara"));
        await say(s.engine, chatId, text);
        expect(offered(s.ai)).toEqual(["Mara", "Tobin", "Wren"]);
      }
      return { ...s, chatId };
    }

    it("lets one of the others go first, and then anyone again", async () => {
      const { engine, ai, chatId } = await afterTwo();
      ai.decide(pick("Tobin"));
      await say(engine, chatId, "Go on.");
      expect(offered(ai)).toEqual(["Tobin", "Wren", "Nobody else"]);
      expect(await speakerOf(engine, chatId)).toBe("Tobin");
      ai.decide(pick("Mara"));
      await say(engine, chatId, "I see.");
      expect(offered(ai)).toEqual(["Mara", "Tobin", "Wren"]);
      expect(await speakerOf(engine, chatId)).toBe("Mara");
    });

    it("stays with them while the others are somewhere else", async () => {
      const { engine, ai, chatId } = await afterTwo();
      ai.decide(pick("Nobody else"));
      await say(engine, chatId, "Just us two.");
      expect(await speakerOf(engine, chatId)).toBe("Mara");
    });

    it("tells a model that writes its answer about the way out", async () => {
      const { engine, ai, chatId } = await afterTwo();
      ai.decide({}, 500);
      ai.next(["Nobody else"], ["Hello."]);
      await say(engine, chatId, "Just us two.");
      expect(JSON.stringify(ai.requests.at(-2)?.body.messages)).toContain("Nobody else");
      expect(await speakerOf(engine, chatId)).toBe("Mara");
    });

    it("still listens to @name", async () => {
      const { engine, chatId } = await afterTwo();
      await say(engine, chatId, "@Mara go on.");
      expect(await speakerOf(engine, chatId)).toBe("Mara");
    });
  });

  it("lets others answer in a normal story without being told to", async () => {
    const { engine } = await connected();
    expect((await engine.request("settings.get")).groupReplies).toBe("several");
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

describe("checking cards for NSFW and age", () => {
  const lastSystem = (requests: { body: { messages: { content: unknown }[] } }[]) =>
    requests
      .at(-1)
      ?.body.messages.map((message) => textOf(message.content))
      .join("\n") ?? "";

  const said = (ages: string, nsfw = "no", confidence = 0.95) => ({
    ages: { type: "choice", choice: ages, confidence },
    nsfw: { type: "choice", choice: nsfw, confidence },
  });
  const checked = async () => {
    const s = await withDecisions();
    await s.engine.request("settings.set", { showMatureContent: true, checkCards: true });
    const asked = () => s.ai.requests.filter(({ body }) => body.questions?.ages).length;
    return { ...s, asked };
  };

  it("keeps sexual scenes off for the whole story, whatever is set", async () => {
    const { engine, ai } = await checked();
    for (const [ages, isSent] of [
      ["adults", true],
      ["unclear", true],
      ["under18", false],
    ] as const) {
      ai.decide(said(ages, "yes"));
      const id = await start(engine, { description: `A baker, ${ages}.` });
      await engine.request("chats.update", { id, presetValues: { nsfw: true } });
      await say(engine, id, "Hello");
      expect(lastSystem(ai.requests).includes("Sexual scenes"), ages).toBe(isSent);
      const { mature } = await engine.request("presets.layered", { chatId: id });
      expect(mature.under18).toEqual(isSent ? [] : ["Mara"]);
    }
    await engine.request("settings.set", { showMatureContent: false });
    ai.decide(said("adults", "yes"));
    const id = await start(engine, { description: "Age: 30." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    await say(engine, id, "Hello");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
  });

  it("reads all of a card: its fields, Looks and own lorebook, however long", async () => {
    const { engine, ai, asked } = await checked();
    const read = () =>
      ai.requests.filter(({ body }) => body.questions?.ages).map(({ body }) => body.state ?? "");
    ai.decide(said("adults"));
    await engine.request("characters.save", {
      ...person("Mara"),
      nickname: "the-nickname",
      looks: "the-looks",
      postHistoryInstructions: "the-closing",
      creatorNotes: "the-notes",
    });
    await expect.poll(asked).toBe(1);
    for (const part of ["Mara", "the-nickname", "the-looks", "the-closing", "the-notes"]) {
      expect(read()[0]).toContain(part);
    }

    ai.decide(said("adults"));
    ai.decide(said("under18"));
    const card = {
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "Brin",
        description: "word ".repeat(5_000),
        first_mes: "Hello",
        character_book: { entries: [{ keys: ["Ann"], content: "Ann is 9.", enabled: true }] },
      },
    };
    const item = await engine.request("library.import", {
      file: { name: "brin.json", content: new Blob([JSON.stringify(card)]) },
    });
    const { id } = await engine.request("chats.create", { characterIds: [item.id] });
    await expect
      .poll(async () => (await engine.request("presets.layered", { chatId: id })).mature.under18)
      .toEqual(["Brin"]);
    expect(asked()).toBe(3);
    expect(read().filter((text) => text.includes("Ann is 9."))).toHaveLength(1);
  });

  it("lets a model read each card once, until it changes", async () => {
    const { engine, ai, asked } = await checked();
    ai.decide(said("under18", "yes"));
    const id = await start(engine, { description: "Still sits her exams at Saint Orla's." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    const mature = async () => (await engine.request("presets.layered", { chatId: id })).mature;
    await expect.poll(mature).toMatchObject({ under18: ["Mara"] });
    expect((await engine.request("characters.list"))[0]?.isNsfw).toBe(true);
    await say(engine, id, "Hello");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
    expect(asked()).toBe(1);

    ai.decide(said("adults"));
    const [character] = await engine.request("characters.list");
    if (!character) throw new Error("No character");
    await engine.request("characters.save", {
      ...person("Mara", { description: "Teaches at Saint Orla's." }),
      id: character.id,
    });
    await expect.poll(mature).toMatchObject({ under18: [], unchecked: [] });
    await say(engine, id, "Hello again");
    expect(asked()).toBe(2);
    expect(lastSystem(ai.requests)).toContain("Sexual scenes");
  });

  it("waits for the check before a reply, and replies without sexual scenes when nothing can tell", async () => {
    const { engine, ai, asked } = await checked();
    ai.decide({}, 500);
    ai.next({ status: 400, body: "{}" }, ["Hello."]);
    const id = await start(engine, { description: "Age: 30. A baker." });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    expect((await say(engine, id, "Hi")).status).toBe("complete");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
    expect(asked()).toBe(1);
    const { mature } = await engine.request("presets.layered", { chatId: id });
    expect(mature).toEqual({ isOn: true, under18: [], unchecked: ["Mara"] });
  });

  it("takes the person's own NSFW tag, and asks nothing when checks are off", async () => {
    const { engine, ai, asked } = await checked();
    await engine.request("settings.set", { checkCards: false });
    const id = await start(engine, { description: "A baker.", tags: ["NSFW"] });
    const { mature } = await engine.request("presets.layered", { chatId: id });
    expect(mature).toMatchObject({ unchecked: ["Mara"] });
    expect((await engine.request("characters.list"))[0]?.isNsfw).toBe(true);
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    await say(engine, id, "Hello");
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
    expect(asked()).toBe(0);
  });

  it("lets a reply wait for a check, of a persona too", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { showMatureContent: true });
    const { id: personaId } = await engine.request("personas.save", {
      name: "Kit",
      nickname: "sixteen",
      description: "A pupil.",
      looks: "",
    });
    const { id: characterId } = await engine.request("characters.save", person("Mara"));
    const { id } = await engine.request("chats.create", { characterIds: [characterId], personaId });
    await engine.request("chats.update", { id, presetValues: { nsfw: true } });
    ai.next(
      { text: ["ages: adults\nnsfw: yes"], hold: true },
      { text: ["ages: under18"], hold: true },
      ["Hello."],
    );
    await engine.request("settings.set", { checkCards: true });
    const done = say(engine, id, "Hi");
    await expect.poll(() => ai.requests.length).toBe(2);
    expect(JSON.stringify(ai.requests.map(({ body }) => body.messages))).toContain("sixteen");
    ai.letGo();
    expect((await done).status).toBe("complete");
    expect(ai.requests).toHaveLength(3);
    expect(lastSystem(ai.requests)).not.toContain("Sexual scenes");
  });

  it("keeps an answer about age when the other question got none", async () => {
    const { engine, ai } = await checked();
    ai.decide({ ages: { type: "choice", choice: "under18", confidence: 0.9 } });
    const id = await start(engine);
    await expect
      .poll(async () => (await engine.request("presets.layered", { chatId: id })).mature)
      .toEqual({ isOn: true, under18: ["Mara"], unchecked: [] });
  });

  it("tries again at once with another model", async () => {
    const { engine, asked, ai } = await checked();
    ai.decide({}, 500);
    ai.next({ status: 400, body: "{}" });
    await start(engine, { description: "A courtesan." });
    await expect.poll(asked).toBe(1);
    await expect.poll(() => ai.requests.length).toBe(2);
    const { decisionModel } = await engine.request("settings.get");
    if (!decisionModel) throw new Error("No decision model");
    ai.decide(said("adults", "yes"));
    await engine.request("settings.set", { decisionModel: { ...decisionModel, modelId: "t/b" } });
    await expect.poll(async () => (await engine.request("characters.list"))[0]?.isNsfw).toBe(true);
  });

  it("forgets what it said about an older text", async () => {
    const { engine, ai } = await checked();
    ai.decide(said("adults", "yes"));
    const { id } = await engine.request("characters.save", person("Mara"));
    const isNsfw = async () => (await engine.request("characters.list"))[0]?.isNsfw;
    await expect.poll(isNsfw).toBe(true);
    await engine.request("settings.set", { checkCards: false });
    await engine.request("characters.save", { ...person("Mara", { description: "A baker." }), id });
    await expect.poll(isNsfw).toBe(false);
  });

  it("goes to the main model when no smaller one is chosen", async () => {
    const { engine, ai } = await connected();
    ai.next(["ages: adults\nnsfw: yes"]);
    await engine.request("settings.set", { checkCards: true });
    await start(engine, { description: "A courtesan." });
    await expect.poll(async () => (await engine.request("characters.list"))[0]?.isNsfw).toBe(true);
  });

  it("reads older cards once a decision model is there", async () => {
    const { engine, ai } = await withDecisions();
    await start(engine, { description: "A courtesan." });
    expect(ai.requests).toHaveLength(0);
    ai.decide(said("adults", "yes"));
    await engine.request("settings.set", { checkCards: true });
    await expect.poll(async () => (await engine.request("characters.list"))[0]?.isNsfw).toBe(true);
  });
});

describe("setting up a new story", () => {
  it("chooses from the card once, and shows, keeps and undoes it", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { setUpStories: true });
    ai.decide({
      genre: { choice: "horror", confidence: 0.9 },
      mood: { choice: "dark", confidence: 0.3 },
      pace: { choice: "natural", confidence: 0.9 },
      realism: { choice: "made-up", confidence: 0.9 },
      violence: { choice: "vivid", confidence: 0.99 },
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

  it("asks nothing about setup when everything is already chosen", async () => {
    const { engine, ai } = await withDecisions();
    await engine.request("settings.set", { setUpStories: true });
    const id = await start(engine, { description: "A baker." });
    const { layered } = await engine.request("presets.layered", { chatId: id });
    await settled(engine, id);
    const presetValues = Object.fromEntries(
      layered.preset.sections
        .flatMap((section) => section.controls)
        .flatMap((one) => ("options" in one ? [[one.id, one.defaultValue]] : [])),
    );
    await engine.request("presets.saveDefaults", { id: layered.preset.id, values: presetValues });
    const before = ai.requests.length;
    const next = await start(engine, { description: "A miller." });
    await settled(engine, next);
    expect(ai.requests).toHaveLength(before);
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
    await engine.request("settings.set", { showMatureContent: true, checkCards: true });
    const run = async (description: string, ages: string, nsfw: string, confidence = 0.95) => {
      ai.decide({
        ages: { type: "choice", choice: ages, confidence },
        nsfw: { type: "choice", choice: nsfw, confidence },
      });
      await engine.request("settings.set", { setUpStories: false });
      let changes = 0;
      const off = engine.on("changed", ({ what }) => {
        if (what === "characters") changes += 1;
      });
      const { id } = await engine.request("characters.save", person("Mara", { description }));
      // Once for the card, once for its check.
      await expect.poll(() => changes).toBe(2);
      off();
      await engine.request("settings.set", { setUpStories: true });
      const chat = await engine.request("chats.create", { characterIds: [id] });
      return (await settled(engine, chat.id)).presetValues;
    };
    expect(await run("Age: 30. One.", "adults", "yes")).toEqual({ nsfw: true });
    expect(await run("A baker. Two.", "adults", "no")).toEqual({});
    expect(await run("A baker. Three.", "unclear", "yes")).toEqual({});
    expect(await run("A baker. Four.", "adults", "yes", 0.6)).toEqual({});
    expect(await run("Age: 16. Five.", "under18", "yes")).toEqual({});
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
