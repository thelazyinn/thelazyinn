import { describe, expect, it } from "vitest";
import {
  DEFAULT_STATS,
  describe as inWords,
  type Mood,
  questionsAbout,
  readMoods,
  setStat,
  statNames,
  transcript,
  withAnswers,
} from "../src/mood.js";

const stats = [...DEFAULT_STATS];
const same = Object.fromEntries(stats.map((_, i) => [`stat${i}`, "same"]));
const mira = (value: number): Mood => ({
  name: "Mira",
  stats: Object.fromEntries(stats.map((name) => [name, value])),
  changes: {},
  trail: [{ x: 0, y: 0, word: "calm" }],
});

describe("the six stats", () => {
  it("takes the story's own names and fills up with the usual ones", () => {
    expect(statNames("Loyalty, Courage")).toEqual([
      "Loyalty",
      "Courage",
      "Trust",
      "Affection",
      "Respect",
      "Confidence",
    ]);
    expect(statNames(undefined)).toEqual(stats);
  });

  it("always gives six different names", () => {
    expect(statNames("Trust, trust,  TRUST ,Hunger")).toHaveLength(6);
    expect(statNames("a,b,c,d,e,f,g,h")).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});

describe("what the AI is asked", () => {
  it("asks how high a stat is the first time, and how it moved after that", () => {
    expect(Object.keys(questionsAbout("Mira", stats, undefined).stat0?.options ?? {})).toContain(
      "very high",
    );
    expect(Object.keys(questionsAbout("Mira", stats, mira(50)).stat0?.options ?? {})).toContain(
      "rose a lot",
    );
  });

  it("stays within what one request may ask, for two people at once", () => {
    const all = {
      ...questionsAbout("Mira", stats, undefined, "p0."),
      ...questionsAbout("Ren", stats, undefined, "p1."),
    };
    expect(Object.keys(all)).toHaveLength(18);
    for (const { options } of Object.values(all)) {
      expect(Object.keys(options).length).toBeLessThanOrEqual(26);
    }
  });
});

describe("answers become values", () => {
  it("starts from the levels, and takes the middle for what wasn't answered", () => {
    const mood = withAnswers("Mira", stats, undefined, { stat0: "high", word: "wary" });
    expect(mood?.stats.Trust).toBe(68);
    expect(mood?.stats.Respect).toBe(50);
    expect(mood?.trail).toEqual([{ x: -0.35, y: 0.3, word: "wary" }]);
  });

  it("moves a stat and remembers by how much", () => {
    const mood = withAnswers("Mira", stats, mira(50), { ...same, stat0: "rose a lot" });
    expect(mood?.stats.Trust).toBe(64);
    expect(mood?.changes).toEqual({ Trust: 14 });
  });

  it("slows down near the ends and never leaves them", () => {
    let mood = mira(90);
    for (let i = 0; i < 40; i += 1) {
      mood = withAnswers("Mira", stats, mood, { ...same, stat0: "rose a lot" }) ?? mood;
    }
    expect(mood.stats.Trust).toBeGreaterThan(95);
    expect(mood.stats.Trust).toBeLessThanOrEqual(100);
  });

  it("changes nothing when nothing was answered", () => {
    expect(withAnswers("Mira", stats, mira(50), { stat0: null, word: null })).toBeUndefined();
  });

  it("bends the line of moods, and keeps only the newest part of it", () => {
    let mood = mira(50);
    mood = withAnswers("Mira", stats, mood, { word: "angry", pleasure: "very bad" }) ?? mood;
    expect(mood.trail.at(-1)?.x).toBeCloseTo(-0.6, 1);
    for (let i = 0; i < 40; i += 1)
      mood = withAnswers("Mira", stats, mood, { word: "sad" }) ?? mood;
    expect(mood.trail).toHaveLength(24);
  });

  it("keeps the values of stats that had other names before", () => {
    const mood = withAnswers("Mira", ["Loyalty", ...stats.slice(1)], mira(70), { word: "happy" });
    expect(mood?.stats.Trust).toBe(70);
    expect(mood?.stats.Loyalty).toBe(50);
  });
});

describe("saved moods", () => {
  it("drops what has the wrong shape", () => {
    expect(readMoods("nonsense")).toEqual({ people: {}, latest: null });
    const moods = readMoods({
      latest: "gone",
      people: {
        a: {
          name: "Mira",
          stats: { Trust: 400, Bad: "x" },
          trail: [{ x: 5, y: 0, word: "sad" }, 3],
        },
        b: 7,
      },
    });
    expect(moods).toEqual({
      latest: null,
      people: {
        a: {
          name: "Mira",
          stats: { Trust: 100 },
          changes: {},
          trail: [{ x: 1, y: 0, word: "sad" }],
        },
      },
    });
  });

  it("takes a correction by hand, within its limits", () => {
    const moods = { people: { a: { ...mira(50), changes: { Trust: 6 } } }, latest: "a" };
    const next = setStat(moods, "a", "Trust", 130).people.a;
    expect(next?.stats.Trust).toBe(100);
    expect(next?.changes).toEqual({});
    expect(setStat(moods, "nobody", "Trust", 10)).toBe(moods);
  });
});

it("tells the writer in words, without a number", () => {
  const text = inWords({ ...mira(85), trail: [{ x: 0, y: 0, word: "wary" }] }, stats);
  expect(text).toContain("Mira feels wary: trust very high");
  expect(text).not.toMatch(/\d/);
});

it("gives the model the end of the story, with names", () => {
  const message = (text: string, by: string | null, role: "user" | "assistant" = "assistant") => ({
    id: text,
    chatId: "c",
    parentMessageId: null,
    senderParticipantId: by,
    role,
    text,
    createdAt: 0,
  });
  const people = [{ id: "p1", name: "Mira" }];
  const all = [message("Hi", null, "user"), message("Oh, hello.", "p1")];
  expect(transcript(all, people, { messages: 8, letters: 500 })).toBe(
    "The user: Hi\n\nMira: Oh, hello.",
  );
  expect(transcript(all, people, { messages: 8, letters: 6 })).toBe("…hello.");
});
