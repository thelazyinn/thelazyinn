import { describe, expect, it } from "vitest";
import { formatWhen, shortCount, whenKind } from "../src/screens/story/format";
import { applyTrigger, findTrigger, matchQuery, parseCommand } from "../src/screens/story/triggers";

const group = { hasGroup: true };

describe("findTrigger", () => {
  it("finds a command only at the start of the message", () => {
    expect(findTrigger("/ti", 3, group)).toEqual({ kind: "/", query: "ti", start: 0, end: 3 });
    expect(findTrigger("hello /ti", 9, group)).toBeNull();
    expect(findTrigger("/title Dawn", 11, group)).toBeNull();
  });

  it("finds a saved text after whitespace, not inside a word", () => {
    expect(findTrigger("Hi #gre", 7, group)).toEqual({ kind: "#", query: "gre", start: 3, end: 7 });
    expect(findTrigger("#", 1, group)?.query).toBe("");
    expect(findTrigger("item#3", 6, group)).toBeNull();
  });

  it("finds a name only in groups", () => {
    expect(findTrigger("Hey @Ma", 7, group)?.kind).toBe("@");
    expect(findTrigger("Hey @Ma", 7, { hasGroup: false })).toBeNull();
  });

  it("looks only before the caret", () => {
    expect(findTrigger("/ti rest", 3, group)?.query).toBe("ti");
  });
});

describe("applyTrigger", () => {
  it("replaces the trigger and puts the caret after the new text", () => {
    const trigger = findTrigger("Hi #gre there", 7, group);
    expect(trigger && applyTrigger("Hi #gre there", trigger, "Good evening")).toEqual({
      text: "Hi Good evening there",
      caret: 15,
    });
  });
});

describe("matchQuery and parseCommand", () => {
  it("puts names that start with the query first", () => {
    expect(matchQuery(["Mara", "Amara", "Tom"], "ma", (n) => n)).toEqual(["Mara", "Amara"]);
    expect(matchQuery(["a", "b"], "", (n) => n)).toEqual(["a", "b"]);
  });

  it("reads a known command with its text", () => {
    const known = ["title", "undo"];
    expect(parseCommand("/title  The Long Night ", known)).toEqual({
      name: "title",
      argument: "The Long Night",
    });
    expect(parseCommand("/undo", known)).toEqual({ name: "undo", argument: "" });
    expect(parseCommand("/shrug", known)).toBeNull();
    expect(parseCommand("not /undo", known)).toBeNull();
  });
});

describe("dates and sizes", () => {
  const now = new Date(2026, 5, 15, 15, 0).getTime();
  it("sorts times into today, yesterday, this week and older", () => {
    expect(whenKind(new Date(2026, 5, 15, 9).getTime(), now)).toBe("today");
    expect(whenKind(new Date(2026, 5, 14, 23).getTime(), now)).toBe("yesterday");
    expect(whenKind(new Date(2026, 5, 11).getTime(), now)).toBe("week");
    expect(whenKind(new Date(2026, 4, 1).getTime(), now)).toBe("older");
    expect(formatWhen(new Date(2026, 5, 14, 23).getTime(), now)).toBe("Yesterday");
  });

  it("shortens counts", () => {
    expect(shortCount(950)).toBe("950");
    expect(shortCount(1_200)).toBe("1.2k");
    expect(shortCount(32_000)).toBe("32k");
    expect(shortCount(128_000)).toBe("128k");
  });
});
