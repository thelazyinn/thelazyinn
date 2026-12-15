import { describe, expect, it } from "vitest";
import { remarkDialogue } from "../src/screens/story/dialogue";
import {
  advanceRatePacer,
  advanceWords,
  completedParagraphPrefix,
  countWords,
  createRatePacer,
  recordArrival,
  remarkWordReveal,
} from "../src/screens/story/streamReveal";

describe("rate-adaptive smooth word reveal", () => {
  it("advances cleanly by whole word boundaries", () => {
    const text = "The rain settled on the roof.";
    expect(text.slice(0, advanceWords(text, 0, 1))).toBe("The ");
    expect(text.slice(0, advanceWords(text, 0, 2))).toBe("The rain ");
    expect(text.slice(0, advanceWords(text, 4, 2))).toBe("The rain settled ");
    expect(advanceWords(text, text.length, 3)).toBe(text.length);
  });

  it("caps long unspaced runs so CJK text and URLs still glide", () => {
    const run = "a".repeat(40);
    const pos = advanceWords(run, 0, 1);
    expect(pos).toBeGreaterThan(0);
    expect(pos).toBeLessThan(run.length);
  });

  it("paces words smoothly across 120Hz frames instead of dumping one word per frame", () => {
    const text = "One two three four five six seven eight";
    let pacer = createRatePacer(0, 8);
    // Start with empty budget to measure pure per-frame accumulation at 120Hz (8ms ticks).
    pacer = { ...pacer, budget: 0 };
    let shown = 0;
    let releases = 0;
    for (let frame = 0; frame < 12; frame += 1) {
      const step = advanceRatePacer(pacer, text, shown, 8, true);
      if (step.nextShown > shown) releases += 1;
      shown = step.nextShown;
      pacer = step.pacer;
    }
    // Over 96ms (~14 w/s default), only 1-2 words should release, never 12.
    expect(releases).toBeGreaterThanOrEqual(1);
    expect(releases).toBeLessThanOrEqual(3);
  });

  it("adapts its EMA words/sec rate upward for fast models and downward for slow models", () => {
    const start = createRatePacer(0, 0);
    // Fast model: 10 words every 200ms (~50 w/s)
    let fast = start;
    fast = recordArrival(fast, 10, 200);
    fast = recordArrival(fast, 20, 400);
    fast = recordArrival(fast, 30, 600);
    expect(fast.wordsPerSec).toBeGreaterThan(30);

    // Slow model: 2 words every 250ms (~8 w/s)
    let slow = start;
    slow = recordArrival(slow, 2, 250);
    slow = recordArrival(slow, 4, 500);
    slow = recordArrival(slow, 6, 750);
    expect(slow.wordsPerSec).toBeLessThan(12);
    expect(slow.wordsPerSec).toBeGreaterThanOrEqual(8);
  });

  it("drains remaining buffered words swiftly once streaming ends", () => {
    const text = "word ".repeat(30).trim();
    let pacer = { ...createRatePacer(0, 30), budget: 0 };
    let shown = 0;
    // Simulate 650ms of 16ms frames after stream completes.
    for (let i = 0; i < 41 && shown < text.length; i += 1) {
      const step = advanceRatePacer(pacer, text, shown, 16, false);
      shown = step.nextShown;
      pacer = step.pacer;
    }
    expect(shown).toBe(text.length);
  });

  it("keeps line-start Markdown block prefixes paired with their first word", () => {
    const list = "Hello.\n\n- First item\n* Second item\n> A quote\n# Heading\n1. One";
    const first = advanceWords(list, 0, 1);
    expect(list.slice(0, first)).toBe("Hello.");
    const second = advanceWords(list, first, 1);
    expect(list.slice(0, second)).toBe("Hello.\n\n- First ");
    const third = advanceWords(list, second, 1);
    expect(list.slice(0, third)).toBe("Hello.\n\n- First item");
    const fourth = advanceWords(list, third, 1);
    expect(list.slice(0, fourth)).toBe("Hello.\n\n- First item\n* Second ");
    const afterQuote = advanceWords(list, fourth, 2);
    expect(list.slice(0, afterQuote)).toBe("Hello.\n\n- First item\n* Second item\n> A ");
    const afterHeading = advanceWords(list, afterQuote, 2);
    expect(list.slice(0, afterHeading)).toBe(
      "Hello.\n\n- First item\n* Second item\n> A quote\n# Heading",
    );
    const afterOrdered = advanceWords(list, afterHeading, 1);
    expect(list.slice(0, afterOrdered)).toBe(list);
  });

  it("holds back a trailing bare Markdown prefix while streaming and releases it once complete", () => {
    const partial = "Hello.\n\n- ";
    const pacer = createRatePacer(0, 2);
    const heldStep = advanceRatePacer(pacer, partial, 6, 16, true);
    expect(heldStep.nextShown).toBe(6);
    expect(heldStep.held).toBe(true);

    const withWord = advanceRatePacer(heldStep.pacer, "Hello.\n\n- First ", 6, 16, true);
    expect(withWord.nextShown).toBe("Hello.\n\n- First ".length);
    expect(withWord.held).toBeUndefined();

    const ended = advanceRatePacer(heldStep.pacer, partial, 6, 16, false);
    expect(ended.nextShown).toBe(partial.length);
  });

  it("counts words cleanly across whitespace", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   \n\t  ")).toBe(0);
    expect(countWords("The rain had settled.")).toBe(4);
  });
});

describe("paragraph-by-paragraph reveal", () => {
  it("holds the first paragraph until a blank line completes it", () => {
    expect(completedParagraphPrefix("The rain had settled.")).toEqual({
      shown: "",
      hasPending: true,
    });
    expect(completedParagraphPrefix("First paragraph.\n\nSecond in progress")).toEqual({
      shown: "First paragraph.",
      hasPending: true,
    });
    expect(completedParagraphPrefix("First.\r\n\r\nSecond.\r\n\r\n")).toEqual({
      shown: "First.\r\n\r\nSecond.",
      hasPending: false,
    });
  });

  it("does not split blank lines inside fenced code blocks", () => {
    const insideFence = "Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;";
    expect(completedParagraphPrefix(insideFence)).toEqual({
      shown: "Intro.",
      hasPending: true,
    });

    const closedFence = "Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter.";
    expect(completedParagraphPrefix(closedFence)).toEqual({
      shown: "Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```",
      hasPending: true,
    });
  });
});

describe("remarkWordReveal", () => {
  type Node = {
    type: string;
    value?: string;
    children?: Node[];
    data?: { hName?: string; hProperties?: Record<string, unknown> };
  };

  it("wraps words in reveal spans with spaces kept outside spans while preserving dialogue <q> and code", () => {
    const tree: Node = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: 'She said "Hello world" ' },
            { type: "inlineCode", value: "foo bar" },
          ],
        },
      ],
    };
    remarkDialogue()(tree);
    remarkWordReveal(0)(tree);

    const p = tree.children?.[0];
    expect(p?.children?.map((c) => c.data?.hName ?? c.type)).toEqual([
      "span",
      "text",
      "span",
      "text",
      "q",
      "text",
      "inlineCode",
    ]);
    expect(p?.children?.[0]?.children?.[0]?.value).toBe("She");
    expect(p?.children?.[1]?.value).toBe(" ");
    expect(p?.children?.[2]?.children?.[0]?.value).toBe("said");
    const quote = p?.children?.[4];
    expect(quote?.data?.hName).toBe("q");
    expect(quote?.children?.map((c) => c.data?.hName ?? c.type)).toEqual(["span", "text", "span"]);
    expect(quote?.children?.[0]?.children?.[0]?.value).toBe('"Hello');
    expect(quote?.children?.[1]?.value).toBe(" ");
    expect(quote?.children?.[2]?.children?.[0]?.value).toBe('world"');
  });

  it("leaves already-visible staticWords unwrapped", () => {
    const tree: Node = {
      type: "root",
      children: [{ type: "paragraph", children: [{ type: "text", value: "One two three" }] }],
    };
    remarkWordReveal(2)(tree);
    const children = tree.children?.[0]?.children ?? [];
    expect(children.map((c) => c.data?.hName ?? c.type)).toEqual([
      "text",
      "text",
      "text",
      "text",
      "span",
    ]);
    expect(children[4]?.children?.[0]?.value).toBe("three");
  });
});
