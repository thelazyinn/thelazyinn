import { describe, expect, it } from "vitest";
import { deterministicCleanup, normalizeCardImages, parseCard } from "../src/index.js";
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

    ai.next(["Hi there!"]);
    await say(engine, chatId, "Hello Mara");
    await expect(
      engine.request("chats.addOpening", { chatId, text: "Too late" }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });
});
