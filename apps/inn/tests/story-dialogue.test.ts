import { describe, expect, it } from "vitest";
import { remarkDialogue, splitDialogue } from "../src/screens/story/dialogue";

const plain = (text: string) =>
  splitDialogue(text).segments.map((s) => (s.isDialogue ? `[${s.text}]` : s.text));

describe("splitDialogue", () => {
  it("finds straight and curly quotes, guillemets and corner brackets", () => {
    expect(plain('He said "hello" and left')).toEqual(["He said ", '["hello"]', " and left"]);
    expect(plain("“Go,” she said")).toEqual(["[“Go,”]", " she said"]);
    expect(plain("« Bonjour » dit-il")).toEqual(["[« Bonjour »]", " dit-il"]);
    expect(plain("「こんにちは」")).toEqual(["[「こんにちは」]"]);
  });

  it("keeps an unclosed quote as dialogue and carries it on", () => {
    const first = splitDialogue('She whispered, "come clo');
    expect(first.segments.at(-1)).toEqual({ text: '"come clo', isDialogue: true });
    expect(first.open).toBe('"');
    const next = splitDialogue('ser," and smiled', first.open);
    expect(next.segments.map((s) => s.text)).toEqual(['ser,"', " and smiled"]);
    expect(next.segments[0]?.isDialogue).toBe(true);
    expect(next.open).toBeNull();
  });

  it("leaves apostrophes and a stray closing quote alone", () => {
    expect(plain("It's fine ” really")).toEqual(["It's fine ” really"]);
  });

  it("returns nothing for empty text", () => {
    expect(splitDialogue("").segments).toEqual([]);
  });
});

type Node = { type: string; value?: string; data?: { hName?: string }; children?: Node[] };
const text = (value: string): Node => ({ type: "text", value });

describe("remarkDialogue", () => {
  it("marks dialogue across inline nodes in one paragraph and resets between paragraphs", () => {
    const tree: Node = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            text('"Come '),
            { type: "emphasis", children: [text("here")] },
            text('," she said "and'),
          ],
        },
        { type: "paragraph", children: [text("plain")] },
      ],
    };
    remarkDialogue()(tree);
    const [first, second] = tree.children as Node[];
    const marks = (first?.children ?? []).map((n) => [n.type, n.value, n.data?.hName]);
    expect(marks).toEqual([
      ["text", '"Come ', "q"],
      ["emphasis", undefined, undefined],
      ["text", ',"', "q"],
      ["text", " she said ", undefined],
      ["text", '"and', "q"],
    ]);
    const inside = first?.children?.[1]?.children?.[0];
    expect(inside?.data?.hName).toBe("q");
    expect(second?.children?.[0]?.data).toBeUndefined();
  });

  it("does not touch links or code", () => {
    const tree: Node = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "link", children: [text('"x"')] },
            { type: "inlineCode", value: '"y"' },
          ],
        },
      ],
    };
    remarkDialogue()(tree);
    const link = tree.children?.[0]?.children?.[0];
    expect(link?.children?.[0]?.data).toBeUndefined();
  });
});
