import type { JsonObject, Lorebook, LorebookEntry } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  placement,
  readSettings,
  recentText,
  type ScanSettings,
  scanBooks,
  toInjections,
} from "../src/scan.js";

function entry(
  name: string,
  keys: string[],
  rules: JsonObject = {},
  extra: Partial<LorebookEntry> = {},
): LorebookEntry {
  return { name, content: `About ${name}.`, keys, isEnabled: true, rules, priority: 0, ...extra };
}
function book(entries: LorebookEntry[], extra: Partial<Lorebook> = {}): Lorebook {
  return {
    id: "b1",
    name: "World",
    description: "",
    isGlobal: true,
    isEnabled: true,
    scanDepth: null,
    tokenBudget: null,
    recursiveScanning: false,
    entries,
    chatIds: [],
    characterIds: [],
    ...extra,
  };
}
const tokens = (text: string) => text.length;
function scan(
  books: Lorebook[],
  messages: string[],
  userText = "",
  settings: ScanSettings = DEFAULT_SETTINGS,
) {
  return scanBooks(books, messages, userText, settings, tokens);
}
const names = (hits: ReturnType<typeof scan>) => hits.map((hit) => hit.entry.name);

describe("what is left out", () => {
  it("skips turned-off books and entries, empty content and empty keys", () => {
    const entries = [
      entry("Off", ["dragon"], {}, { isEnabled: false }),
      entry("Empty", ["dragon"], {}, { content: "  " }),
      entry("NoKeys", []),
      entry("BlankKey", ["  "]),
      entry("Ok", ["dragon"]),
    ];
    expect(names(scan([book(entries)], ["a dragon"]))).toEqual(["Ok"]);
    expect(scan([book(entries, { isEnabled: false })], ["a dragon"])).toEqual([]);
  });

  it("skips a bad pattern instead of failing", () => {
    const entries = [
      entry("Bad", ["(unclosed"], { useRegex: true }),
      entry("TooLong", ["a".repeat(500)], { useRegex: true }),
      entry("Good", ["dra(g|k)on"], { useRegex: true }),
    ];
    expect(names(scan([book(entries)], ["a dragon"]))).toEqual(["Good"]);
  });

  it("reads slash patterns and flags", () => {
    const hits = scan([book([entry("Slash", ["/DRAGON/i"], { useRegex: true })])], ["a dragon"]);
    expect(names(hits)).toEqual(["Slash"]);
    const sensitive = entry("Case", ["/DRAGON/"], { useRegex: true, caseSensitive: true });
    expect(scan([book([sensitive])], ["a dragon"])).toEqual([]);
  });
});

describe("matching", () => {
  it("matches whole words only when asked", () => {
    const entries = [entry("Ann", ["Ann"])];
    expect(scan([book(entries)], ["I met Anna"])).toEqual([]);
    expect(names(scan([book(entries)], ["I met Ann."]))).toEqual(["Ann"]);
    expect(names(scan([book(entries)], ["Ann's hat"]))).toEqual(["Ann"]);
    expect(
      names(scan([book(entries)], ["I met Anna"], "", { scanDepth: 4, wholeWord: false })),
    ).toEqual(["Ann"]);
  });

  it("matches languages written without spaces", () => {
    const entries = [entry("Magic", ["魔法"]), entry("Seoul", ["서울"])];
    expect(names(scan([book(entries)], ["彼は魔法使いです", "서울에서 만나요"]))).toEqual([
      "Magic",
      "Seoul",
    ]);
  });

  it("checks the edges only where the key has letters", () => {
    expect(names(scan([book([entry("Mr", ["Mr."])])], ["Hello Mr. Smith"]))).toEqual(["Mr"]);
    expect(scan([book([entry("Mr", ["Mr."])])], ["Hello Amr. Smith"])).toEqual([]);
  });

  it("ignores case unless asked", () => {
    expect(names(scan([book([entry("A", ["Dragon"])])], ["DRAGON"]))).toEqual(["A"]);
    expect(scan([book([entry("A", ["Dragon"], { caseSensitive: true })])], ["dragon"])).toEqual([]);
  });

  it("needs a secondary key when selective", () => {
    const e = entry("Pair", ["king"], { selective: true, secondaryKeys: ["crown", "throne"] });
    expect(scan([book([e])], ["the king"])).toEqual([]);
    expect(names(scan([book([e])], ["the king and his throne"]))).toEqual(["Pair"]);
    const plain = entry("Plain", ["king"], { selective: true, secondaryKeys: [] });
    expect(names(scan([book([plain])], ["the king"]))).toEqual(["Plain"]);
  });

  it("always includes constant entries and says why", () => {
    const [hit] = scan([book([entry("Law", [], { constant: true })])], []);
    expect(hit?.why).toBe("Always on");
  });

  it("says which key matched", () => {
    const [hit] = scan([book([entry("Dragon", ["wyrm", "dragon"])])], ["a dragon"]);
    expect(hit?.why).toBe('Matched "dragon"');
  });
});

describe("what is searched", () => {
  it("looks only at the latest messages, plus what the user just wrote", () => {
    const entries = [entry("Old", ["old"]), entry("New", ["new"]), entry("Typed", ["typed"])];
    const messages = ["old news", "m2", "m3", "m4", "new things"];
    expect(names(scan([book(entries)], messages, "typed now"))).toEqual(["New", "Typed"]);
  });

  it("uses the book's own depth over the default", () => {
    const entries = [entry("Old", ["old"])];
    const messages = ["old news", "m2", "m3"];
    expect(scan([book(entries)], messages)).toHaveLength(1);
    expect(scan([book(entries, { scanDepth: 1 })], messages)).toEqual([]);
    expect(scan([book(entries)], messages, "", { scanDepth: 0, wholeWord: true })).toEqual([]);
  });

  it("does not search the user's text twice", () => {
    expect(recentText(["hi", "hello"], "hello", 2)).toBe("hi\nhello");
    expect(recentText(["hi"], "yo", 0)).toBe("yo");
  });

  it("reads settings safely", () => {
    expect(readSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(readSettings({ scanDepth: "x", wholeWord: "yes" })).toEqual(DEFAULT_SETTINGS);
    expect(readSettings({ scanDepth: 900.7, wholeWord: false })).toEqual({
      scanDepth: 50,
      wholeWord: false,
    });
    expect(readSettings({ scanDepth: -3 }).scanDepth).toBe(0);
  });
});

describe("recursive scanning", () => {
  it("follows mentions inside activated entries", () => {
    const entries = [
      entry("King", ["king"], {}, { content: "The king lives in Eldoria." }),
      entry("Eldoria", ["Eldoria"], {}, { content: "A green land beyond the Ash Sea." }),
      entry("Ash Sea", ["Ash Sea"]),
    ];
    const hits = scan([book(entries, { recursiveScanning: true })], ["the king"]);
    expect(names(hits)).toEqual(["King", "Eldoria", "Ash Sea"]);
    expect(hits[1]?.why).toBe('Mentioned in "King"');
    expect(names(scan([book(entries)], ["the king"]))).toEqual(["King"]);
  });

  it("stops when entries point at each other, and after a few steps", () => {
    const loop = [
      entry("A", ["alpha"], {}, { content: "beta" }),
      entry("B", ["beta"], {}, { content: "alpha" }),
    ];
    expect(names(scan([book(loop, { recursiveScanning: true })], ["alpha"]))).toEqual(["A", "B"]);

    const chain = Array.from({ length: 10 }, (_, i) =>
      entry(`E${i}`, [`k${i}`], {}, { content: `k${i + 1}` }),
    );
    expect(scan([book(chain, { recursiveScanning: true })], ["k0"])).toHaveLength(4);
  });
});

describe("order and size limit", () => {
  it("puts higher priority first, then book order", () => {
    const entries = [
      entry("Low", ["x"], {}, { priority: 1 }),
      entry("High", ["x"], {}, { priority: 9 }),
      entry("Low2", ["x"], {}, { priority: 1 }),
    ];
    expect(names(scan([book(entries)], ["x"]))).toEqual(["High", "Low", "Low2"]);
  });

  it("drops whole entries from the bottom when the budget runs out", () => {
    const entries = [
      entry("Big", ["x"], {}, { content: "a".repeat(50), priority: 1 }),
      entry("Top", ["x"], {}, { content: "b".repeat(30), priority: 9 }),
      entry("Mid", ["x"], {}, { content: "c".repeat(30), priority: 5 }),
    ];
    const hits = scan([book(entries, { tokenBudget: 70 })], ["x"]);
    expect(hits.map((hit) => [hit.entry.name, hit.leftOut])).toEqual([
      ["Top", false],
      ["Mid", false],
      ["Big", true],
    ]);
    expect(toInjections(hits).map((i) => i.content[0])).toEqual(["b", "c"]);
  });

  it("applies the budget to each book on its own", () => {
    const a = book([entry("A", ["x"], {}, { content: "a".repeat(40) })], {
      id: "a",
      tokenBudget: 10,
    });
    const b = book([entry("B", ["x"], {}, { content: "b".repeat(40) })], { id: "b" });
    expect(scan([a, b], ["x"]).map((hit) => hit.leftOut)).toEqual([true, false]);
  });
});

describe("where text goes", () => {
  it("puts changing entries before the history, never in the cached start", () => {
    expect(placement(entry("A", ["x"], { position: "before_char" })).anchor).toEqual({
      zone: "beforeHistory",
    });
    expect(placement(entry("A", ["x"])).anchor).toEqual({ zone: "beforeHistory" });
  });

  it("puts 'after' entries below 'before' ones", () => {
    const before = placement(entry("A", ["x"], { position: "before_char" }, { priority: 5 }));
    const after = placement(entry("A", ["x"], { position: "after_char" }, { priority: 5 }));
    expect(after.anchor).toEqual({ zone: "beforeHistory" });
    expect(after.priority).toBeLessThan(before.priority);
  });

  it("goes into the history when a depth is given", () => {
    expect(placement(entry("A", ["x"], { depth: 2 })).anchor).toEqual({
      zone: "inHistory",
      depth: 2,
    });
    expect(placement(entry("A", ["x"], { depth: -1 })).anchor).toEqual({ zone: "beforeHistory" });
    expect(placement(entry("A", ["x"], { position: 4 })).anchor).toEqual({
      zone: "inHistory",
      depth: 4,
    });
  });

  it("gives each injection a stable id", () => {
    const [injection] = toInjections(scan([book([entry("A", ["x"])])], ["x"]));
    expect(injection).toMatchObject({ id: "b1:0", role: "system", content: "About A." });
  });
});
