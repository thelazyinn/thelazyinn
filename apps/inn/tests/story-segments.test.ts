import type { MessagePart } from "@thelazyinn/core";
import { describe, expect, it } from "vitest";
import { segmentsOf } from "../src/screens/story/segments";

const text = (value: string): MessagePart => ({ type: "text", text: value });
const thinking: MessagePart = { type: "thinking", text: "hmm" };
const tool = (name: string): MessagePart => ({
  type: "tool_call",
  id: name,
  tool: name,
  args: {},
  status: "completed",
});

const shape = (parts: MessagePart[], isThinkingHidden = false) =>
  segmentsOf(parts, {
    isShown: (part) => part.tool === "roll",
    isThinkingHidden,
  }).map((one) => `${one.kind}:${one.indexes.join(",")}`);

describe("segmentsOf", () => {
  it("keeps a plain reply as one run of words", () => {
    expect(shape([text("a"), text("b")])).toEqual(["words:0,1"]);
  });

  it("puts a shown tool where it happened, between the words", () => {
    expect(shape([text("a"), tool("roll"), text("b")])).toEqual(["words:0", "shown:1", "words:2"]);
  });

  it("gives thinking its own line at each place it happened", () => {
    expect(shape([thinking, tool("roll"), thinking, text("b")])).toEqual([
      "activity:0",
      "shown:1",
      "activity:2",
      "words:3",
    ]);
  });

  it("does not split words around a silent tool", () => {
    expect(shape([thinking, text("a"), tool("note"), text("b")])).toEqual([
      "activity:0,2",
      "words:1,3",
    ]);
    expect(shape([text("a"), tool("note"), text("b")])).toEqual(["activity:1", "words:0,2"]);
  });

  it("shows a silent tool after the words while nothing follows it", () => {
    expect(shape([text("a"), tool("note")])).toEqual(["words:0", "activity:1"]);
  });

  it("splits words around thinking", () => {
    expect(shape([text("a"), thinking, text("b")])).toEqual(["words:0", "activity:1", "words:2"]);
  });

  it("does not split on thinking an addon hides, or on empty text", () => {
    expect(shape([text("a"), thinking, text("b")], true)).toEqual(["words:0,2"]);
    expect(shape([thinking, text("  "), thinking])).toEqual(["activity:0,2"]);
  });

  it("keeps pictures with the words", () => {
    const picture: MessagePart = { type: "image", hash: "a".repeat(64) };
    expect(shape([picture, text("a"), tool("roll")])).toEqual(["words:1,0", "shown:2"]);
    expect(shape([tool("roll"), picture])).toEqual(["shown:0", "words:1"]);
  });
});
