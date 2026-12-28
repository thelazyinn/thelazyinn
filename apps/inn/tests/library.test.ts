import type { Lorebook } from "@thelazyinn/core";
import { validatePresetV1 } from "@thelazyinn/core";
import type { PresetV1 } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { importAll, placeOf } from "../src/screens/library/importing";
import {
  characterToForm,
  copyName,
  draftToForm,
  emptyCharacter,
  filterCharacters,
  formToCharacter,
  isMatureCard,
  move,
  tagsOf,
} from "../src/screens/library/logic";
import {
  entryToForm,
  filterEntries,
  formToEntry,
  formToLorebook,
  lorebookToForm,
} from "../src/screens/library/lorebookLogic";
import {
  addBlock,
  changeBlock,
  describeCondition,
  describeIssue,
  hiddenParts,
  moveBlock,
  newPreset,
  orderedBlocks,
  removeBlock,
  resolveValues,
} from "../src/screens/library/presetLogic";

const cards = [
  { id: "1", name: "Mira", tags: ["fantasy", "cozy"], summary: "A baker in a quiet town" },
  { id: "2", name: "Ash", tags: ["fantasy"], summary: "A weary knight" },
  { id: "3", name: "Zed", tags: [], summary: "Robot mechanic" },
];

describe("characters", () => {
  it("filters by words and tag together", () => {
    expect(filterCharacters(cards, { query: "", tag: null })).toHaveLength(3);
    expect(filterCharacters(cards, { query: "baker QUIET", tag: null }).map((c) => c.id)).toEqual([
      "1",
    ]);
    expect(filterCharacters(cards, { query: "", tag: "fantasy" }).map((c) => c.id)).toEqual([
      "1",
      "2",
    ]);
    expect(filterCharacters(cards, { query: "knight", tag: "cozy" })).toEqual([]);
    expect(filterCharacters(cards, { query: "cozy", tag: null }).map((c) => c.id)).toEqual(["1"]);
  });

  it("tells NSFW cards by their tags or the check, and filters by it", () => {
    const noir = { id: "4", name: "Noir", tags: ["NSFW", "mystery"], summary: "Mature card" };
    const velvet = { id: "5", name: "Velvet", tags: ["18+"], summary: "Adult card" };
    const mixed = [...cards, noir, velvet];
    expect(isMatureCard(cards[0] ?? noir)).toBe(false);
    expect(isMatureCard(noir)).toBe(true);
    expect(isMatureCard(velvet)).toBe(true);
    expect(
      filterCharacters(mixed, { query: "", tag: null, isNsfw: false }).map((c) => c.id),
    ).toEqual(["1", "2", "3"]);
    expect(
      filterCharacters(mixed, { query: "", tag: null, isNsfw: true }).map((c) => c.id),
    ).toEqual(["4", "5"]);
    expect(filterCharacters(mixed, { query: "", tag: null })).toHaveLength(5);
    expect(isMatureCard({ tags: [], isNsfw: true })).toBe(true);
    expect(tagsOf(mixed)).not.toContain("NSFW");
  });

  it("lists tags, commonest first", () => {
    expect(tagsOf(cards)).toEqual(["fantasy", "cozy"]);
  });

  it("maps the form to what the engine saves", () => {
    const form = {
      ...emptyCharacter(),
      name: "  Mira ",
      nickname: " Mi ",
      looks: "Red hair, green eyes",
      greetings: ["Hello", "  ", "Hi there"],
      tags: [" cozy ", "cozy", ""],
    };
    const saved = formToCharacter(form, "abc");
    expect(saved).toMatchObject({
      id: "abc",
      name: "Mira",
      nickname: "Mi",
      looks: "Red hair, green eyes",
      greetings: ["Hello", "Hi there"],
      tags: ["cozy"],
    });
    expect("avatar" in saved).toBe(false);
    expect("picture" in saved).toBe(false);
  });

  it("says what happens to the picture", () => {
    const blob = new Blob(["x"]);
    expect(formToCharacter({ ...emptyCharacter(), name: "A", picture: null }).avatar).toBeNull();
    expect(formToCharacter({ ...emptyCharacter(), name: "A", picture: blob }).avatar).toBe(blob);
  });

  it("keeps looks when a character opens in the form", () => {
    const { picture: _picture, ...fields } = { ...emptyCharacter(), looks: "Tall, grey cloak" };
    expect(
      characterToForm({ ...fields, id: "1", avatarHash: null, isOptimized: false }).looks,
    ).toBe("Tall, grey cloak");
  });

  it("opens a character without greetings with one empty greeting", () => {
    const {
      id: _id,
      avatarHash: _hash,
      ...fields
    } = {
      ...emptyCharacter(),
      id: "1",
      avatarHash: null,
      greetings: [],
    };
    expect(
      characterToForm({ ...fields, id: "1", avatarHash: null, isOptimized: false }).greetings,
    ).toEqual([""]);
  });

  it("turns a drafted character into an editor form", () => {
    const form = draftToForm("  Mira ", {
      description: "A baker in a quiet town.",
      personality: "Warm and stubborn.",
      scenario: "Dawn in the bakery.",
      greeting: "*She dusts flour off her hands.*",
      exampleDialogue: "<START>\n{{user}}: Hi\n{{char}}: Morning.",
      looks: "Red hair, green eyes, linen apron.",
      tags: ["cozy", "fantasy"],
    });
    expect(form).toEqual({
      ...emptyCharacter(),
      name: "Mira",
      description: "A baker in a quiet town.",
      personality: "Warm and stubborn.",
      scenario: "Dawn in the bakery.",
      greetings: ["*She dusts flour off her hands.*"],
      exampleDialogue: "<START>\n{{user}}: Hi\n{{char}}: Morning.",
      looks: "Red hair, green eyes, linen apron.",
      tags: ["cozy", "fantasy"],
    });
  });

  it("names copies and moves items", () => {
    expect(copyName("Mira")).toBe("Mira (copy)");
    expect(move(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(move(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });
});

const book: Lorebook = {
  id: "b1",
  name: "World",
  description: "Notes",
  isGlobal: false,
  isEnabled: true,
  scanDepth: 4,
  tokenBudget: null,
  recursiveScanning: true,
  chatIds: ["c1"],
  characterIds: ["k1"],
  entries: [
    {
      id: "e1",
      name: "Harbor",
      content: "A foggy harbor.",
      keys: ["harbor", "port"],
      isEnabled: true,
      priority: 5,
      rules: { position: 7, depth: 3, weird: { a: 1 }, secondaryKeys: ["fog"], selective: true },
      extras: { comment: "keep me", extensions: { x: 1 } },
    },
  ],
};

describe("lorebook form", () => {
  it("keeps unknown rules, extras and ids when nothing changed", () => {
    const form = lorebookToForm(book);
    const [entry] = form.entries;
    const saved = formToLorebook(form, "b1");
    expect(saved.entries[0]).toEqual(book.entries[0]);
    expect(saved).toMatchObject({
      id: "b1",
      scanDepth: 4,
      tokenBudget: null,
      recursiveScanning: true,
    });
    expect(entry && formToEntry(entry).rules).toEqual(book.entries[0]?.rules);
  });

  it("changes only the rules that were edited", () => {
    const [entry] = lorebookToForm(book).entries;
    if (!entry) throw new Error("no entry");
    const saved = formToEntry({
      ...entry,
      isAlways: true,
      isPattern: true,
      secondaryKeys: [],
      position: "after_char",
    });
    expect(saved.rules).toEqual({
      position: "after_char",
      depth: 3,
      weird: { a: 1 },
      secondaryKeys: [],
      selective: false,
      constant: true,
      useRegex: true,
    });
    expect(saved.extras).toEqual({ comment: "keep me", extensions: { x: 1 } });
  });

  it("does not add rules nobody set", () => {
    const entry = entryToForm({
      name: "",
      content: "x",
      keys: ["k"],
      isEnabled: true,
      rules: {},
      priority: 0,
    });
    expect(formToEntry(entry).rules).toEqual({});
    expect(formToEntry(entry).name).toBe("k");
  });

  it("reads numbers from the text fields", () => {
    const form = { ...lorebookToForm(book), scanDepth: "", tokenBudget: " 500 " };
    expect(formToLorebook(form)).toMatchObject({ scanDepth: null, tokenBudget: 500 });
  });

  it("searches entries by name, keywords and text", () => {
    const entries = lorebookToForm(book).entries;
    expect(filterEntries(entries, "port")).toHaveLength(1);
    expect(filterEntries(entries, "foggy")).toHaveLength(1);
    expect(filterEntries(entries, "castle")).toHaveLength(0);
  });
});

const preset: PresetV1 = {
  schemaVersion: "lazyinn-preset/v1",
  id: "p",
  name: "P",
  sections: [
    {
      id: "main",
      title: "Main",
      controls: [
        {
          id: "mode",
          type: "radio",
          label: "Mode",
          defaultValue: "a",
          options: [
            { value: "a", label: "Calm" },
            { value: "b", label: "Wild" },
          ],
        },
        {
          id: "wild",
          type: "slider",
          label: "Wildness",
          min: 0,
          max: 10,
          step: 1,
          defaultValue: 5,
          showWhen: { control: "mode", eq: "b" },
        },
        {
          id: "note",
          type: "text",
          label: "Note",
          defaultValue: "",
          showWhen: { all: [{ control: "wild", gte: 8 }, { not: { control: "mode", eq: "a" } }] },
        },
      ],
    },
    {
      id: "extra",
      title: "Extra",
      showWhen: { control: "mode", eq: "b" },
      controls: [{ id: "flag", type: "toggle", label: "Flag", defaultValue: false }],
    },
  ],
  blocks: [
    { id: "one", name: "One", prompt: "1" },
    { id: "two", name: "Two", prompt: "2", showWhen: { control: "mode", neq: "a" } },
    { id: "three", name: "Three", prompt: "3", depth: 2 },
  ],
  order: ["one", "mode", "@history", "two"],
};

describe("preset controls", () => {
  it("hides controls and sections that depend on other choices", () => {
    const calm = hiddenParts(preset, {});
    expect([...calm.controls].sort()).toEqual(["flag", "note", "wild"]);
    expect([...calm.sections]).toEqual(["extra"]);
    const wild = hiddenParts(preset, { mode: "b", wild: 9 });
    expect([...wild.controls]).toEqual([]);
    expect(hiddenParts(preset, { mode: "b", wild: 3 }).controls.has("note")).toBe(true);
  });

  it("shows the NSFW section only while mature content is on", () => {
    const nsfw: PresetV1 = {
      ...preset,
      sections: [
        {
          id: "mature",
          title: "NSFW",
          showWhen: { flag: "matureContent" },
          controls: [{ id: "nsfw", type: "toggle", label: "Allow", defaultValue: false }],
        },
      ],
    };
    expect([...hiddenParts(nsfw, {}, false).sections]).toEqual(["mature"]);
    expect([...hiddenParts(nsfw, {}, true).sections]).toEqual([]);
  });

  it("shows what only counts outside voice mode, and what only counts in it", () => {
    const section = (id: string, showWhen: PresetV1["sections"][number]["showWhen"]) => ({
      id,
      title: id,
      showWhen,
      controls: [{ id: `${id}On`, type: "toggle" as const, label: id, defaultValue: false }],
    });
    const flag = "isVoiceMode" as const;
    const sections = [section("prose", { not: { flag } }), section("spoken", { flag })];
    expect([...hiddenParts({ ...preset, sections }, {}).sections]).toEqual([]);
  });

  it("falls back to the default when a saved value does not fit", () => {
    const values = resolveValues(preset, { mode: 5, wild: 7 });
    expect(values.get("mode")).toBe("a");
    expect(values.get("wild")).toBe(7);
  });

  it("describes when a block shows, in the preset's own words", () => {
    expect(describeCondition({ control: "mode", neq: "a" }, preset)).toBe("Mode is not Calm");
    expect(
      describeCondition({ all: [{ control: "wild", gte: 8 }, { flag: "isGroupChat" }] }, preset),
    ).toBe("Wildness is at least 8 and the story has several characters");
    expect(describeCondition({ varNonEmpty: "char.description" }, preset)).toBe(
      "char.description is filled in",
    );
  });
});

describe("preset text blocks", () => {
  it("lists blocks in sending order, depth blocks last", () => {
    expect(orderedBlocks(preset).map((b) => b.id)).toEqual(["one", "two", "three"]);
  });

  it("moves a block by swapping places in the order", () => {
    expect(moveBlock(preset, "two", -1).order).toEqual(["two", "mode", "@history", "one"]);
    expect(moveBlock(preset, "one", -1)).toBe(preset);
  });

  it("adds a block that the engine accepts, and removes it again", () => {
    const base = newPreset("Mine");
    expect(validatePresetV1(base).ok).toBe(true);
    const added = changeBlock(addBlock(base), "block-2", { prompt: "Hello" });
    expect(added.order.indexOf("block-2")).toBeLessThan(added.order.indexOf("@history"));
    expect(validatePresetV1(added).ok).toBe(true);
    expect(removeBlock(added, "block-2")).toEqual(base);
  });
});

describe("importing", () => {
  const file = (name: string) => ({ name, content: new Blob([name]) });
  const item = (name: string) => ({ kind: "characters" as const, id: name, name });

  it("asks about files that were imported before and carries on after a failure", async () => {
    const calls: string[] = [];
    const out = await importAll([file("a.png"), file("b.json"), file("c.png"), file("d.png")], {
      run: async (f, choice) => {
        calls.push(`${f.name}:${choice ?? ""}`);
        if (f.name === "b.json") throw new Error("broken");
        if (f.name === "a.png" && !choice)
          throw { code: "ALREADY_IMPORTED", details: { name: "Mira" } };
        if (f.name === "d.png") throw { code: "ALREADY_IMPORTED" };
        return item(f.name);
      },
      decide: async (_f, name) => (name === "Mira" ? "replace" : "skip"),
      explain: (error) => (error as Error).message,
    });
    expect(calls).toEqual(["a.png:", "a.png:replace", "b.json:", "c.png:", "d.png:"]);
    expect(out.map((o) => o.item?.id ?? o.message ?? "skipped")).toEqual([
      "a.png",
      "broken",
      "c.png",
      "skipped",
    ]);
  });

  it("points at the imported thing", () => {
    expect(placeOf(item("x"))).toEqual(["library", "characters", "x"]);
    expect(placeOf({ kind: "themes", id: "t", name: "T" })).toEqual(["settings"]);
  });
});

describe("preset problems", () => {
  it("names the block a problem is in", () => {
    expect(describeIssue(preset, "blocks.1.prompt: Must not be empty")).toBe(
      "The text of “Two”: Must not be empty",
    );
    expect(describeIssue(preset, "order: Something")).toBe("order: Something");
    expect(describeIssue(preset, "blocks.9.prompt: Nope")).toBe("blocks.9.prompt: Nope");
  });
});
