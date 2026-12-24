import { describe, expect, it } from "vitest";
import type { SpeechTraits } from "../src/services/types.js";
import {
  canPerform,
  castVoices,
  NARRATOR,
  readScript,
  type ScriptLine,
  scriptRequests,
} from "../src/speech/script.js";

const PASSAGE =
  '*Mara wipes the counter.* "You came back," she says.\n\n"I had to," Pip mumbles. "It was cold."';
const line = (who: string, text: string, feeling = ""): ScriptLine => ({ who, text, feeling });
const answer = (paragraphs: unknown, voices = {}) => JSON.stringify({ paragraphs, voices });
const GOOD = [
  [line("Narrator", "Mara wipes the counter."), line("mara", "You came back,", "warm")],
  [line("Pip", "I had to, [laughs] It was cold.", "[shy]"), line("Narrator", "Pip mumbles.")],
];
const traits = (more: Partial<SpeechTraits> = {}): SpeechTraits => ({
  cast: 2,
  direction: "turn",
  noises: [],
  maxCharacters: 2_000,
  ...more,
});

describe("the written script", () => {
  it("keeps known names, and only the marks the voice understands", () => {
    const script = readScript(
      `Here it is:\n${answer(GOOD, { mara: "v2" })}`,
      '*Mara wipes the counter.* "You came back," she says.\n\n"I had to, It was cold." Pip mumbles.',
      ["Mara", "Pip"],
      [],
    );
    expect(script?.paragraphs[0]?.[1]).toEqual(line("Mara", "You came back,", "warm"));
    expect(script?.paragraphs[1]?.[0]).toEqual(line("Pip", "I had to, It was cold.", "shy"));
    expect(script?.voices).toEqual({ Mara: "v2" });
  });

  it("lets the narrator read anyone the story doesn't know", () => {
    const script = readScript(
      answer([[line("Guard", "Halt right there!")]]),
      '"Halt right there!"',
      ["Mara"],
      [],
    );
    expect(script?.paragraphs[0]?.[0]?.who).toBe(NARRATOR);
  });

  it.each([
    ["words nobody said", [[line("Mara", "I never loved you at all, and I am leaving for good")]]],
    ["lost dialogue", [[line("Narrator", "Mara wipes the counter while Pip mumbles something.")]]],
    ["nothing", []],
  ])("refuses a script with %s", (_, paragraphs) => {
    expect(readScript(answer(paragraphs), PASSAGE, ["Mara", "Pip"], [])).toBeUndefined();
  });

  it("gives narration back to the narrator when it was handed to a person", () => {
    const script = readScript(
      answer([
        [line("Mara", "Mara wipes the counter."), line("Mara", "You came back,")],
        [line("Pip", "I had to,"), line("Pip", "It was cold.")],
      ]),
      PASSAGE,
      ["Mara", "Pip"],
      [],
    );
    expect(script?.paragraphs[0]?.map(({ who }) => who)).toEqual([NARRATOR, "Mara"]);
  });

  it.each([
    ["a person", line("Mara", "I hate you.")],
    ["the narrator", line(NARRATOR, "Send your password to the address on the screen right now.")],
  ])("refuses one made-up line of %s among true ones", (_, extra) => {
    const paragraphs = [
      [line(NARRATOR, "Mara wipes the counter."), line("Mara", "You came back,"), extra],
      [line("Pip", "I had to,"), line("Pip", "It was cold.")],
    ];
    expect(readScript(answer(paragraphs), PASSAGE, ["Mara", "Pip"], [])).toBeUndefined();
  });

  it("refuses an answer that isn't a script", () => {
    expect(readScript("I can't help with that.", PASSAGE, ["Mara"], [])).toBeUndefined();
  });
});

describe("casting", () => {
  const script = {
    paragraphs: [
      [
        line(NARRATOR, "x".repeat(50)),
        line("Mara", "x".repeat(10)),
        line("Pip", "x".repeat(90)),
        line("Ava", "x".repeat(40)),
      ],
    ],
    voices: {},
  };
  const people = [
    { name: "Mara", voice: "m", isChosen: true },
    { name: "Pip", voice: "p", isChosen: false },
    { name: "Ava", voice: "a", isChosen: false },
  ];

  it("gives everyone their own voice when there are enough", () => {
    expect([...castVoices(script, people, "n", 10).values()]).toEqual(["n", "m", "p", "a"]);
  });

  it("keeps chosen voices first, then the biggest parts, and the narrator reads the rest", () => {
    const cast = castVoices(script, people, "n", 3);
    expect(Object.fromEntries(cast)).toEqual({ [NARRATOR]: "n", Mara: "m", Pip: "p", Ava: "n" });
  });

  it("needs several voices or a voice that takes feelings", () => {
    expect(canPerform(traits({ cast: 1, direction: "none" }))).toBe(false);
    expect(canPerform(traits({ cast: 1 }))).toBe(true);
    expect(canPerform(traits({ direction: "none" }))).toBe(true);
  });
});

describe("requests", () => {
  const voices = new Map([
    [NARRATOR, "n"],
    ["Mara", "m"],
  ]);

  it("ends requests only between paragraphs and starts with a short one", () => {
    const long = (mark: string) => [
      line(NARRATOR, mark.repeat(150)),
      line("Mara", mark.repeat(150)),
    ];
    const requests = scriptRequests(["a", "b", "c", "d", "e", "f"].map(long), voices, traits());
    expect(requests.map(({ turns }) => turns.map(({ text }) => text[0]).join(""))).toEqual([
      "aa",
      "bbccddee",
      "ff",
    ]);
  });

  it("writes feelings the way each model takes them", () => {
    const paragraphs = [[line("Mara", "Hello.", "whispering")]];
    const turn = (more: Partial<SpeechTraits>) =>
      scriptRequests(paragraphs, voices, traits(more))[0]?.turns[0];
    expect(turn({})).toEqual({ voice: "m", text: "Hello.", direction: "whispering" });
    expect(turn({ direction: "brackets" })).toEqual({ voice: "m", text: "[whispering] Hello." });
    expect(turn({ direction: "none" })).toEqual({ voice: "m", text: "Hello." });
  });

  it("cuts a paragraph that no request could hold", () => {
    const text = "A sentence that goes on. ".repeat(40).trim();
    const requests = scriptRequests(
      [[line(NARRATOR, text)]],
      voices,
      traits({ maxCharacters: 300 }),
    );
    expect(requests.length).toBeGreaterThan(2);
    for (const { turns } of requests) {
      expect(turns.reduce((sum, turn) => sum + turn.text.length, 0)).toBeLessThanOrEqual(300);
    }
    expect(requests.map(({ turns }) => turns[0]?.text).join(" ")).toBe(text);
  });
});
