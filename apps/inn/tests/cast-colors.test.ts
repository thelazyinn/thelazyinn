import type { CastMember } from "@thelazyinn/core";
import { describe, expect, it } from "vitest";
import { castColors } from "../src/screens/story/castColors";

const ai = (id: string, color: CastMember["color"] = null) => ({ id, kind: "ai" as const, color });
const me = { id: "0", kind: "human" as const, color: null };

describe("colors in a group", () => {
  it("leaves a story with one character plain", () => {
    expect(castColors([me, ai("1", "rose")]).size).toBe(0);
  });

  it("gives everyone their own, whatever order the cast is in", () => {
    const colors = castColors([me, ai("1"), ai("2"), ai("3")]);
    expect(new Set(colors.values()).size).toBe(3);
    expect(colors.has("0")).toBe(false);
    expect(castColors([ai("3"), me, ai("1"), ai("2")]).get("2")).toBe(colors.get("2"));
    expect(castColors([me, ai("1"), ai("2"), ai("3"), ai("4")]).get("3")).toBe(colors.get("3"));
  });

  it("keeps a chosen color for one person, and none for someone who wants none", () => {
    const first = castColors([ai("1"), ai("2")]).get("1");
    const colors = castColors([ai("1"), ai("2", first), ai("3", "none")]);
    expect(colors.get("2")).toBe(first);
    expect(colors.get("1")).not.toBe(first);
    expect(colors.has("3")).toBe(false);
  });

  it("only recolors the one whose color was taken", () => {
    const before = castColors([ai("1"), ai("2"), ai("3"), ai("4")]);
    const after = castColors([ai("1", before.get("2")), ai("2"), ai("3"), ai("4")]);
    expect(after.get("3")).toBe(before.get("3"));
    expect(after.get("4")).toBe(before.get("4"));
    expect(new Set(after.values()).size).toBe(4);
  });

  it("starts over when a crowd has used them all", () => {
    const crowd = Array.from({ length: 12 }, (_, i) => ai(String(i + 10)));
    expect(castColors(crowd).size).toBe(12);
  });
});
