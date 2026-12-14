import { describe, expect, it } from "vitest";
// The real validator, to prove the output is valid. Tests only; the addon itself uses `inn.presets`.
import { validatePresetV1 } from "../../../core/src/presets/schema.js";
import { convertPreset, rewriteMacros } from "../src/convert.js";

const marker = (identifier: string) => ({
  identifier,
  name: identifier,
  system_prompt: true,
  marker: true,
});

const tavern = {
  temperature: 1,
  prompts: [
    {
      identifier: "main",
      name: "Main Prompt",
      system_prompt: true,
      role: "system",
      content:
        "Write {{char}}'s reply to <USER>. {{// keep short}}{{random::a::b}} Setting: {{scenario}}.{{trim}}",
    },
    {
      identifier: "nsfw",
      name: "Auxiliary Prompt",
      system_prompt: true,
      role: "system",
      content: "",
    },
    {
      identifier: "enhanceDefinitions",
      name: "Enhance",
      system_prompt: true,
      content: "Be vivid.",
    },
    {
      identifier: "jailbreak",
      name: "Post-History",
      system_prompt: true,
      role: "system",
      content: "",
    },
    marker("worldInfoBefore"),
    marker("worldInfoAfter"),
    marker("charDescription"),
    marker("charPersonality"),
    marker("scenario"),
    marker("personaDescription"),
    marker("dialogueExamples"),
    marker("chatHistory"),
    marker("mysteryMarker"),
    {
      identifier: "3f2a-9c",
      name: "Present tense",
      content: "Write in present tense.",
      role: "system",
    },
    {
      identifier: "depth-note",
      name: "Reminder",
      content: "Stay in character.",
      role: "user",
      injection_position: 1,
      injection_depth: 2,
    },
    { identifier: "only-trim", name: "Nothing", content: "{{trim}}" },
    { identifier: "unlisted", name: "Unlisted", content: "Never used." },
  ],
  prompt_order: [
    { character_id: 100000, order: [{ identifier: "main", enabled: true }] },
    {
      character_id: 100001,
      order: [
        { identifier: "main", enabled: true },
        { identifier: "worldInfoBefore", enabled: true },
        { identifier: "charDescription", enabled: true },
        { identifier: "charPersonality", enabled: false },
        { identifier: "scenario", enabled: true },
        { identifier: "enhanceDefinitions", enabled: false },
        { identifier: "nsfw", enabled: false },
        { identifier: "worldInfoAfter", enabled: true },
        { identifier: "dialogueExamples", enabled: true },
        { identifier: "personaDescription", enabled: true },
        { identifier: "3f2a-9c", enabled: true },
        { identifier: "depth-note", enabled: true },
        { identifier: "only-trim", enabled: true },
        { identifier: "mysteryMarker", enabled: true },
        { identifier: "ghost", enabled: true },
        { identifier: "chatHistory", enabled: true },
        { identifier: "jailbreak", enabled: true },
      ],
    },
  ],
};

function convert(raw: unknown, name = "My Preset") {
  const result = convertPreset(raw, name);
  if (!result.ok) throw new Error(result.error);
  return result.conversion;
}

describe("things that aren't presets", () => {
  it.each([
    null,
    5,
    "text",
    [],
    {},
    { prompts: "x" },
    { prompts: [] },
    { prompts: [1, null, "x"] },
  ])("refuses %j with a plain reason", (raw) => {
    const result = convertPreset(raw, "x");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(10);
  });
});

describe("macros", () => {
  const rewrite = (text: string) => {
    const lost: string[] = [];
    return { text: rewriteMacros(text, lost), lost };
  };

  it("maps what we have", () => {
    expect(
      rewrite("{{char}} {{USER}} {{Description}} {{persona}} {{mesExamples}} {{char.name}}").text,
    ).toBe(
      "{{char}} {{user}} {{char.description}} {{user.description}} {{char.exampleDialogue}} {{char.name}}",
    );
    expect(rewrite("<BOT> meets <user>").text).toBe("{{char}} meets {{user}}");
    expect(rewrite("a{{newline}}b{{trim}}").text).toBe("a\nb");
  });

  it("removes and reports what we don't have", () => {
    const { text, lost } = rewrite(
      "x {{random::a::b}} y {{setvar::n::{{char}}}} z {{lastMessage}}",
    );
    expect(text).toBe("x  y  z ");
    expect(lost).toEqual(["{{random::a::b}}", "{{setvar::n::{{char}}}}", "{{lastMessage}}"]);
  });

  it("drops comments quietly and never leaves a half-open pair", () => {
    expect(rewrite("a{{// hidden}}b").lost).toEqual([]);
    const open = rewrite("a {{ never closed");
    expect(open.text).not.toContain("{{");
    expect(open.lost).toHaveLength(1);
  });
});

describe("a SillyTavern preset", () => {
  const { preset, notes } = convert(tavern);

  it("becomes a valid preset", () => {
    const checked = validatePresetV1(preset);
    expect(checked.ok ? [] : checked.issues).toEqual([]);
    expect(preset.id).toBe("my-preset");
    expect(preset.name).toBe("My Preset");
  });

  it("places history once, with history-after prompts behind it", () => {
    const at = preset.order.indexOf("@history");
    expect(preset.order.filter((item) => item === "@history")).toHaveLength(1);
    expect(preset.order.slice(at + 1)).toEqual(["@anchor:postHistory", "jailbreak"]);
    expect(preset.order.indexOf("main")).toBeLessThan(at);
    expect(preset.order.indexOf("@anchor:staticPrefix")).toBeLessThan(
      preset.order.indexOf("@anchor:beforeHistory"),
    );
  });

  it("maps markers to our variables", () => {
    const prompts = Object.fromEntries(preset.blocks.map((block) => [block.id, block.prompt]));
    expect(prompts.charDescription).toBe("{{char.description}}");
    expect(prompts.scenario).toBe("{{char.scenario}}");
    expect(prompts.personaDescription).toBe("{{user.description}}");
    expect(prompts.dialogueExamples).toBe("{{char.exampleDialogue}}");
    expect(prompts.jailbreak).toBe("{{char.postHistoryInstructions}}");
    expect(prompts.main).toBe("Write {{char}}'s reply to {{user}}.  Setting: {{char.scenario}}.");
  });

  it("makes optional prompts switches", () => {
    const controls = preset.sections.flatMap((section) => section.controls);
    const byId = Object.fromEntries(controls.map((control) => [control.id, control]));
    expect(byId["p-3f2a-9c"]).toMatchObject({
      type: "toggle",
      defaultValue: true,
      prompt: "Write in present tense.",
    });
    expect(byId.charPersonality).toMatchObject({
      type: "toggle",
      defaultValue: false,
      prompt: "{{char.personality}}",
    });
    expect(byId.enhanceDefinitions).toMatchObject({ defaultValue: false });
    expect(preset.blocks.some((block) => block.id === "main")).toBe(true);
  });

  it("keeps depth prompts out of the order", () => {
    const control = preset.sections[0]?.controls.find((c) => c.id === "depth-note");
    expect(control).toMatchObject({ depth: 2, role: "user" });
    expect(preset.order).not.toContain("depth-note");
  });

  it("reports what it changed or left out", () => {
    const all = notes.map((note) => note.text).join("\n");
    expect(all).toContain("{{random::a::b}}");
    expect(all).toContain("comment");
    expect(all).toContain("World info");
    expect(all).toContain("temperature");
    expect(all).toContain('"mysteryMarker"');
    expect(all).toContain('"ghost"');
    expect(all).toContain('"Nothing" had nothing');
    expect(all).toContain("1 prompt was not in the order");
    expect(notes[0]?.level).toBe("warning");
  });
});

describe("older or sparser files", () => {
  it("uses list order when there is no prompt order", () => {
    const { preset, notes } = convert({
      prompts: [
        { identifier: "main", content: "Be kind." },
        { identifier: "chatHistory", marker: true },
      ],
    });
    expect(preset.order).toEqual([
      "main",
      "@anchor:staticPrefix",
      "@anchor:beforeHistory",
      "@history",
      "@anchor:postHistory",
    ]);
    expect(notes.map((n) => n.text).join()).toContain("no prompt order");
    expect(validatePresetV1(preset).ok).toBe(true);
  });

  it("still has a history spot when the file has none", () => {
    const { preset, notes } = convert({ prompts: [{ identifier: "main", content: "Hi" }] });
    expect(preset.order).toContain("@history");
    expect(notes.map((n) => n.text).join()).toContain("no chat history");
    expect(validatePresetV1(preset).ok).toBe(true);
  });

  it("makes safe, unique ids", () => {
    const { preset } = convert(
      {
        prompts: [
          { identifier: "1 bad id!", name: "A", content: "a", system_prompt: true },
          { identifier: "1-bad-id-", name: "B", content: "b", system_prompt: true },
          { identifier: "chatHistory", marker: true },
        ],
      },
      "  Odd Name!! ",
    );
    expect(preset.blocks.map((b) => b.id)).toEqual(["p-1-bad-id-", "p-1-bad-id--2"]);
    expect(preset.id).toBe("odd-name");
    expect(preset.name).toBe("Odd Name!!");
    expect(validatePresetV1(preset).ok).toBe(true);
  });

  it("falls back to a safe id for an unusable name", () => {
    const { preset } = convert({ prompts: [{ identifier: "main", content: "x" }] }, "!!!");
    expect(preset.id).toBe("imported-preset");
  });
});
