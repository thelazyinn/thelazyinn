import { describe, expect, it } from "vitest";
import {
  deterministicCleanup,
  normalizeCardImages,
  normalizeCardImagesWithEdits,
  parseCard,
} from "../src/index.js";
import { connected, person, say, tale } from "./engine-setup.js";

describe("card cleanup and optimization flag", () => {
  it("normalizes macros, markup, whitespace, tags, and empty greetings deterministically", () => {
    const cleaned = deterministicCleanup({
      name: "  Ada\u200B  Lovelace ",
      nickname: " Ada ",
      description: "<p>Hello {{ CHAR }} & <USER>!<br/>Line 2</p>\n\n\n\n[b]Bold[/b][img]x[/img]",
      personality: "Sharp   \r\nKind",
      scenario: "  Rainy night  ",
      greetings: ["  <BOT> waves at {{USER}}. ", "   ", "Second"],
      exampleDialogue: "<START>\n{{user}}: Hi",
      systemPrompt: "Keep it brief.  ",
      postHistoryInstructions: "",
      creatorNotes: "Credit",
      looks: "Dark coat",
      tags: [" Fantasy ", "fantasy", "COZY", ""],
    });
    expect(cleaned.name).toBe("Ada Lovelace");
    expect(cleaned.nickname).toBe("Ada");
    expect(cleaned.description).toBe("Hello {{char}} & {{user}}!\nLine 2\n\nBold");
    expect(cleaned.personality).toBe("Sharp\nKind");
    expect(cleaned.scenario).toBe("Rainy night");
    expect(cleaned.greetings).toEqual(["{{char}} waves at {{user}}.", "Second"]);
    expect(cleaned.tags).toEqual(["fantasy", "cozy"]);

    const shaped = deterministicCleanup({
      ...cleaned,
      name: "Family 👩‍👩‍👧‍👦",
      description: "<p>First.</p><p>Second.</p><p>a<span>b</span>c</p>\u200C",
    });
    expect(shaped.name).toBe("Family 👩‍👩‍👧‍👦");
    expect(shaped.description).toBe("First.\n\nSecond.\n\nabc\n\u200C");
  });

  it("normalizes HTTPS card images across HTML, malformed ImgChest snippets, BBCode, and linked Markdown", () => {
    const input = [
      '<img href="https://imgchest.com/p/o24azepx37l"><img src="https://cdn.imgchest.com/files/a.png"></a>',
      '<a href="https://example.com"><img src="https://cdn.example.com/b.jpg" alt="Rain [scene]"></a>',
      '<img src="https://cdn.example.com/c.webp" />',
      "[img]https://cdn.example.com/d.png[/img]",
      "[![Cover](https://cdn.example.com/e.png)](https://example.com/page)",
      '<img src="http://insecure.example.com/x.png">',
      '<img src="javascript:alert(1)">',
      '<img src="data:image/png;base64,AAAA">',
      "[img]not-a-url[/img]",
    ].join("\n");
    expect(normalizeCardImages(input)).toBe(
      [
        "![](https://cdn.imgchest.com/files/a.png)",
        "![Rain scene](https://cdn.example.com/b.jpg)",
        "![](https://cdn.example.com/c.webp)",
        "![](https://cdn.example.com/d.png)",
        "![Cover](https://cdn.example.com/e.png)",
        '<img src="http://insecure.example.com/x.png">',
        '<img src="javascript:alert(1)">',
        '<img src="data:image/png;base64,AAAA">',
        "[img]not-a-url[/img]",
      ].join("\n"),
    );

    const raw = '<img src="https://example.com/x.png">\n\nhello';
    const res = normalizeCardImagesWithEdits(raw);
    expect(res.text).toBe("![](https://example.com/x.png)\n\nhello");
    expect(res.edits).toEqual([{ start: 0, end: 37, replacementLength: 30 }]);

    // Adversarial unclosed/repeated tags finish quickly in linear time.
    const crafted = `${"<a href=x ".repeat(10_000)}<img src="https://example.com/ok.png">`;
    expect(normalizeCardImages(crafted)).toContain("![](https://example.com/ok.png)");
  });

  it("persists isOptimized in extensions.lazyinn and preserves it on edits and JSON export", async () => {
    const { engine } = await connected();
    const { id } = await engine.request("characters.save", {
      name: "Maren",
      nickname: "",
      description: "Innkeeper",
      personality: "Warm",
      scenario: "Evening",
      greetings: ["Welcome!"],
      exampleDialogue: "",
      systemPrompt: "",
      postHistoryInstructions: "",
      creatorNotes: "",
      looks: "Apron",
      tags: [],
    });
    const before = await engine.request("characters.get", { id });
    expect(before.isOptimized).toBe(false);

    const { id: _id, avatarHash: _a, isOptimized: _o, ...fields } = before;
    await engine.request("characters.save", { ...fields, id, isOptimized: true });
    expect((await engine.request("characters.get", { id })).isOptimized).toBe(true);

    // Subsequent edit without passing isOptimized keeps it true.
    await engine.request("characters.save", { ...fields, id, description: "Updated" });
    expect((await engine.request("characters.get", { id })).isOptimized).toBe(true);

    const exported = await engine.request("library.export", {
      kind: "characters",
      id,
      format: "json",
    });
    const parsed = parseCard(new Uint8Array(await exported.content.arrayBuffer()));
    const data = parsed.card.data as { extensions?: { lazyinn?: { optimized?: number } } };
    expect(data.extensions?.lazyinn?.optimized).toBe(1);
  });

  it("runs helper-model cleanup without mutating greetings unless requested", async () => {
    const { engine, ai } = await connected();
    const { id } = await engine.request("characters.save", {
      name: "Pip",
      nickname: "",
      description: "W++ blob",
      personality: "Curious",
      scenario: "",
      greetings: ["Original {{CHAR}} line."],
      exampleDialogue: "",
      systemPrompt: "Jailbreak text",
      postHistoryInstructions: "",
      creatorNotes: "",
      looks: "",
      tags: ["Cozy"],
    });
    ai.next([
      JSON.stringify({
        name: "Pip",
        nickname: "",
        description: "Clean prose about {{char}}.",
        personality: "Curious and quick.",
        scenario: "Dusk in the harbor.",
        exampleDialogue: "",
        looks: "Small lantern keeper in a wool coat.",
        tags: ["cozy", "harbor"],
        greetings: ["Should be ignored"],
        notes: ["Converted W++ to prose"],
      }),
    ]);
    const res = await engine.request("characters.cleanup", { characterId: id });
    expect(res.cleaned.description).toBe("Clean prose about {{char}}.");
    expect(res.cleaned.looks).toBe("Small lantern keeper in a wool coat.");
    expect(res.cleaned.greetings).toEqual(["Original {{char}} line."]);
    expect(res.hasPromptInstructions).toBe(true);
    expect(res.notes).toEqual(["Converted W++ to prose"]);
    const sent = JSON.stringify(ai.requests.at(-1)?.body.messages);
    expect(sent).toContain("firstGreetingPreview");
    expect(sent).toContain("Original {{char}} line.");
  });

  it("keeps original greetings on count mismatch, accepts matching count, and does not truncate >12 tags", async () => {
    const { engine, ai } = await connected();
    const manyTags = Array.from({ length: 15 }, (_, i) => `tag-${i + 1}`);
    const { id } = await engine.request(
      "characters.save",
      person("Pip", { greetings: ["First", "Second"], tags: manyTags }),
    );
    ai.next([
      JSON.stringify({
        name: "Pip",
        nickname: "",
        description: "Clean",
        personality: "",
        scenario: "",
        exampleDialogue: "",
        looks: "",
        tags: manyTags,
        greetings: ["Only one"],
        notes: [],
      }),
    ]);
    const mismatch = await engine.request("characters.cleanup", {
      characterId: id,
      rewriteGreetings: true,
    });
    expect(mismatch.cleaned.greetings).toEqual(["First", "Second"]);
    expect(mismatch.notes).toContain(
      "Kept original greetings because the model returned a different count.",
    );
    expect(mismatch.cleaned.tags).toHaveLength(15);

    ai.next([
      JSON.stringify({
        name: "Pip",
        nickname: "",
        description: "Clean",
        personality: "",
        scenario: "",
        exampleDialogue: "",
        looks: "",
        greetings: ["First v2", "Second v2"],
        notes: [],
      }),
    ]);
    const matched = await engine.request("characters.cleanup", {
      characterId: id,
      rewriteGreetings: true,
    });
    expect(matched.cleaned.greetings).toEqual(["First v2", "Second v2"]);
    expect(matched.cleaned.tags).toHaveLength(15);
  });

  it("rewrites scenario and optionally updates the first greeting without saving", async () => {
    const { engine, ai } = await connected();
    const { id } = await engine.request(
      "characters.save",
      person("Wren", { scenario: "Quiet study", greetings: ["Hello."] }),
    );
    ai.next([
      JSON.stringify({
        value: "A rain-soaked train station at midnight.",
        greeting: "*{{char}} lowers her umbrella.* You're late, {{user}}.",
      }),
    ]);
    const rewritten = await engine.request("characters.rewriteField", {
      characterId: id,
      field: "scenario",
      instruction: "Make it a train station",
      updateGreeting: true,
    });
    expect(rewritten.value).toBe("A rain-soaked train station at midnight.");
    expect(rewritten.greeting).toContain("You're late");
    // Original card is untouched until saved.
    expect((await engine.request("characters.get", { id })).scenario).toBe("Quiet study");
  });

  it("preserves custom extensions and lorebook links when saving with copyFromId", async () => {
    const { engine } = await connected();
    const cardJson = JSON.stringify({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "Original",
        description: "Desc",
        personality: "",
        scenario: "Old",
        first_mes: "Hi",
        alternate_greetings: [],
        mes_example: "",
        system_prompt: "",
        post_history_instructions: "",
        creator_notes: "",
        tags: [],
        extensions: { vendor: { keep: 42 } },
        character_book: {
          name: "World",
          entries: [
            { keys: ["gate"], content: "Ancient gate.", enabled: true, insertion_order: 0 },
          ],
        },
      },
    });
    const imported = await engine.request("library.import", {
      file: {
        name: "orig.json",
        content: new Blob([cardJson], { type: "application/json" }),
      },
    });
    const origId = imported.id;
    const orig = await engine.request("characters.get", { id: origId });
    const { id: _id, avatarHash: _a, isOptimized: _o, ...fields } = orig;
    const { id: copyId } = await engine.request("characters.save", {
      ...fields,
      copyFromId: origId,
      name: "Original (copy)",
      scenario: "New",
    });
    const exported = await engine.request("library.export", {
      kind: "characters",
      id: copyId,
      format: "json",
    });
    const parsed = parseCard(new Uint8Array(await exported.content.arrayBuffer()));
    const data = parsed.card.data as {
      scenario?: string;
      extensions?: { vendor?: { keep?: number } };
    };
    expect(data.scenario).toBe("New");
    expect(data.extensions?.vendor?.keep).toBe(42);
    expect(parsed.lorebook?.entries).toHaveLength(1);
  });
});

describe("personas written with AI", () => {
  const lastText = (ai: { requests: { body: unknown }[] }) =>
    JSON.stringify(ai.requests.at(-1)?.body);

  it("writes one from a few words, without saving it", async () => {
    const { engine, ai } = await connected();
    ai.next([
      JSON.stringify({
        name: "Rowan Vale",
        nickname: "Row",
        description: "{{char}} mends boats and {{ char }} owes money.",
        looks: "Tall.\nUsually wears: a tarred coat",
      }),
    ]);
    const draft = await engine.request("personas.draft", {
      name: "",
      details: "a boat mender in debt",
      characterId: null,
      pictures: [],
      model: null,
    });
    expect(draft).toEqual({
      name: "Rowan Vale",
      nickname: "Row",
      description: "{{user}} mends boats and {{user}} owes money.",
      looks: "Tall.\nUsually wears: a tarred coat",
    });
    expect(lastText(ai)).toContain("a boat mender in debt");
    expect(await engine.request("personas.list", undefined)).toHaveLength(0);
  });

  it("starts from a character without its greetings and scenario, and leaves the card alone", async () => {
    const { engine, ai } = await connected();
    const { id } = await engine.request(
      "characters.save",
      person("Wren", {
        description: "{{char}} keeps bees.",
        scenario: "SCENE_NOT_SENT",
        greetings: ["GREETING_NOT_SENT"],
      }),
    );
    const before = await engine.request("characters.get", { id });
    ai.next([JSON.stringify({ name: "", description: "{{user}} keeps bees.", looks: "" })]);
    const draft = await engine.request("personas.draft", {
      name: "",
      details: "make her older",
      characterId: id,
      pictures: [],
      model: null,
    });
    expect(draft.name).toBe("Wren");
    expect(draft.description).toBe("{{user}} keeps bees.");
    expect(lastText(ai)).toContain("{{char}} keeps bees.");
    expect(lastText(ai)).toContain("make her older");
    expect(lastText(ai)).not.toContain("NOT_SENT");
    expect(await engine.request("characters.get", { id })).toEqual(before);
  });

  it("asks for something to go on, and says when the answer is of no use", async () => {
    const { engine, ai } = await connected();
    const empty = { name: " ", details: "", characterId: null, pictures: [], model: null };
    await expect(engine.request("personas.draft", empty)).rejects.toMatchObject({
      code: "INVALID",
    });
    ai.next(["no json here"]);
    await expect(engine.request("personas.draft", { ...empty, name: "Ada" })).rejects.toMatchObject(
      { code: "PICTURE_WRITER_FAILED" },
    );
  });

  it("rewrites a field of a persona that isn't saved yet", async () => {
    const { engine, ai } = await connected();
    ai.next([JSON.stringify({ value: "{{char}} is a retired sailor." })]);
    const { value } = await engine.request("personas.rewriteField", {
      persona: { name: "Ada", description: "{{user}} is a sailor.", looks: "Grey eyes" },
      field: "description",
      instruction: "retired",
      model: null,
    });
    expect(value).toBe("{{user}} is a retired sailor.");
    expect(lastText(ai)).toContain("Grey eyes");
  });
});

describe("story openings", () => {
  it("drafts an opening through the story preset with all present characters and omits the old greeting", async () => {
    const { engine, ai } = await connected();
    const { id: aiko } = await engine.request(
      "characters.save",
      person("Aiko", {
        description: "A rain-loving baker.",
        greetings: ["OLD_GREETING_SHOULD_NOT_BE_SENT"],
      }),
    );
    const { id: zelda } = await engine.request(
      "characters.save",
      person("Zelda", { description: "A wandering cartographer." }),
    );
    const { id: chatId } = await engine.request("chats.create", {
      characterIds: [aiko],
      greeting: 0,
    });
    await engine.request("cast.add", { chatId, characterId: zelda });
    await engine.request("notes.save", { chatId, text: "KEEP_COZY_TONE" });
    ai.next(["Aiko: *The bakery bell chimes as Aiko and Zelda look up together.*"]);
    const drafted = await engine.request("chats.draftOpening", {
      chatId,
      idea: "Sudden storm",
    });
    expect(drafted.text).toBe("*The bakery bell chimes as Aiko and Zelda look up together.*");
    const sent = JSON.stringify(ai.requests.at(-1)?.body);
    expect(sent).toContain("rain-loving baker");
    expect(sent).toContain("wandering cartographer");
    expect(sent).toContain("KEEP_COZY_TONE");
    expect(sent).toContain("Sudden storm");
    expect(sent).toContain("Write a new opening message for this story as Aiko");
    expect(sent).toContain("do not speak for them");
    expect(sent).not.toContain("OLD_GREETING_SHOULD_NOT_BE_SENT");
  });

  it("rejects oversized opening prompts before contacting the model", async () => {
    const { engine, ai } = await connected();
    const { id: aiko } = await engine.request(
      "characters.save",
      person("Aiko", { description: "word ".repeat(3_000) }),
    );
    const { id: chatId } = await engine.request("chats.create", {
      characterIds: [aiko],
      greeting: null,
    });
    await engine.request("chats.update", { id: chatId, memoryLimit: 512 });
    const before = ai.requests.length;
    await expect(engine.request("chats.draftOpening", { chatId, idea: "" })).rejects.toMatchObject({
      code: "FIXED_PARTS_TOO_LARGE",
    });
    expect(ai.requests.length).toBe(before);
  });

  it("adds a new opening as a swipeable root sibling and blocks it after conversation starts", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    const initialCount =
      (await engine.request("chats.open", { id: chatId })).messages[0]?.versionCount ?? 0;
    await engine.request("chats.addOpening", {
      chatId,
      text: "*{{char}} waves to {{user}} from the pier.*",
    });
    const opened = await engine.request("chats.open", { id: chatId });
    expect(opened.messages).toHaveLength(1);
    expect(opened.messages[0]?.versionCount).toBe(initialCount + 1);
    expect(opened.messages[0]?.versionIndex).toBe(initialCount);
    expect(opened.messages[0]?.parts[0]).toMatchObject({
      type: "text",
      text: "*Mara waves to You from the pier.*",
    });

    // Expands {{char}} with the character's nickname when present.
    const { id: maren } = await engine.request(
      "characters.save",
      person("Maren Holloway", { nickname: "Maren" }),
    );
    const { id: nickChat } = await engine.request("chats.create", {
      characterIds: [maren],
      greeting: null,
    });
    await engine.request("chats.addOpening", { chatId: nickChat, text: "{{char}} waves." });
    const nickOpened = await engine.request("chats.open", { id: nickChat });
    expect(nickOpened.messages[0]?.parts[0]).toMatchObject({
      type: "text",
      text: "Maren waves.",
    });

    ai.next(["Hi there!"]);
    await say(engine, chatId, "Hello Mara");
    await expect(
      engine.request("chats.addOpening", { chatId, text: "Too late" }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });
});
