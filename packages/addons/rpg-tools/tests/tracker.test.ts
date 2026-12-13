import { describe, expect, it } from "vitest";
import { parseTrack } from "../src/command.js";
import {
  addToMeter,
  type Change,
  changeItem,
  emptyTrackers,
  parseTrackers,
  setFact,
  setMeter,
  summarize,
  type Trackers,
} from "../src/tracker.js";

function ok(change: Change): Trackers {
  if (!change.ok) throw new Error(change.error);
  return change.trackers;
}

describe("parseTrackers", () => {
  it.each([null, 7, "x", [], {}, { characters: "no" }, { characters: [7, null, "x"] }])(
    "treats %j as empty",
    (raw) => {
      expect(parseTrackers(raw)).toEqual(emptyTrackers());
    },
  );

  it("drops parts with the wrong shape and keeps the rest", () => {
    const parsed = parseTrackers({
      characters: [
        {
          name: "Mira",
          meters: [
            { name: "HP", value: 5, max: 10 },
            { name: "Bad", value: "five" },
            { name: "", value: 1 },
            { name: "Huge", value: 1e30 },
          ],
          facts: [
            { label: "Mood", text: "wary" },
            { label: "Empty", text: "" },
          ],
          items: [
            { name: "Rope", count: 2 },
            { name: "Half", count: 1.5 },
            { name: "None", count: 0 },
          ],
        },
        { name: "", meters: [] },
      ],
    });
    expect(parsed.characters).toHaveLength(1);
    expect(parsed.characters[0]?.meters).toEqual([{ name: "HP", value: 5, max: 10 }]);
    expect(parsed.characters[0]?.facts).toEqual([{ label: "Mood", text: "wary" }]);
    expect(parsed.characters[0]?.items).toEqual([{ name: "Rope", count: 2 }]);
  });

  it("removes braces so names can't pretend to be template variables", () => {
    const parsed = parseTrackers({
      characters: [{ name: "{{user}}", meters: [{ name: "x", value: 1 }] }],
    });
    expect(parsed.characters[0]?.name).toBe("user");
  });
});

describe("changes", () => {
  it("refuses empty names and bad numbers", () => {
    expect(setMeter(emptyTrackers(), "", "HP", { value: 1 }).ok).toBe(false);
    expect(setMeter(emptyTrackers(), "Mira", "", { value: 1 }).ok).toBe(false);
    expect(setMeter(emptyTrackers(), "Mira", "HP", {}).ok).toBe(false);
    expect(setMeter(emptyTrackers(), "Mira", "HP", { value: Number.NaN }).ok).toBe(false);
    expect(setMeter(emptyTrackers(), "Mira", "HP", { max: -1 }).ok).toBe(false);
    expect(addToMeter(emptyTrackers(), "Mira", "HP", Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(changeItem(emptyTrackers(), "Mira", "Rope", 0).ok).toBe(false);
    expect(changeItem(emptyTrackers(), "Mira", "Rope", 1.5).ok).toBe(false);
    expect(setFact(emptyTrackers(), "Mira", "", "x").ok).toBe(false);
  });

  it("does not change the old value when a change fails", () => {
    const before = ok(setMeter(emptyTrackers(), "Mira", "HP", { value: 5, max: 10 }));
    const copy = structuredClone(before);
    expect(changeItem(before, "Mira", "Rope", -1).ok).toBe(false);
    expect(before).toEqual(copy);
  });

  it("sets, adds and clamps a meter", () => {
    let t = ok(setMeter(emptyTrackers(), "Mira", "HP", { value: 12, max: 20 }));
    t = ok(addToMeter(t, "mira", "hp", 50));
    expect(t.characters[0]?.meters[0]).toEqual({ name: "HP", value: 20, max: 20 });
    t = ok(addToMeter(t, "Mira", "HP", -100));
    expect(t.characters[0]?.meters[0]?.value).toBe(0);
    expect(t.characters).toHaveLength(1);
  });

  it("starts a new meter at its maximum when only a maximum is given", () => {
    const t = ok(setMeter(emptyTrackers(), "Mira", "HP", { max: 8 }));
    expect(t.characters[0]?.meters[0]).toEqual({ name: "HP", value: 8, max: 8 });
  });

  it("lets a meter without a maximum go below zero", () => {
    const t = ok(addToMeter(emptyTrackers(), "Mira", "Karma", -3));
    expect(t.characters[0]?.meters[0]?.value).toBe(-3);
  });

  it("keeps notes and removes them with empty text", () => {
    let t = ok(setFact(emptyTrackers(), "Mira", "Mood", "wary"));
    t = ok(setFact(t, "Mira", "mood", "calm"));
    expect(t.characters[0]?.facts).toEqual([{ label: "Mood", text: "calm" }]);
    t = ok(setFact(t, "Mira", "Mood", ""));
    expect(t.characters).toHaveLength(0);
  });

  it("adds and removes items, and refuses to go below zero", () => {
    let t = ok(changeItem(emptyTrackers(), "Mira", "Rope", 2));
    t = ok(changeItem(t, "Mira", "rope", -1));
    expect(t.characters[0]?.items).toEqual([{ name: "Rope", count: 1 }]);
    const tooMany = changeItem(t, "Mira", "Rope", -2);
    expect(tooMany.ok ? "" : tooMany.error).toBe("Mira only has 1 Rope.");
    t = ok(changeItem(t, "Mira", "Rope", -1));
    expect(t.characters).toHaveLength(0);
    expect(changeItem(emptyTrackers(), "Mira", "Rope", -1).ok).toBe(false);
  });

  it("limits how many characters are tracked", () => {
    let t = emptyTrackers();
    for (let i = 0; i < 20; i++) t = ok(setFact(t, `C${i}`, "a", "b"));
    expect(setFact(t, "One more", "a", "b").ok).toBe(false);
  });

  it("writes a short summary for the AI", () => {
    let t = ok(setMeter(emptyTrackers(), "Mira", "HP", { value: 12, max: 20 }));
    t = ok(setFact(t, "Mira", "Mood", "wary"));
    t = ok(changeItem(t, "Mira", "Rope", 1));
    t = ok(changeItem(t, "Mira", "Potion", 2));
    expect(summarize(t)).toBe("Mira: HP 12/20; Mood: wary; carrying Rope, 2 Potion");
  });
});

describe("parseTrack", () => {
  const names = ["Mira", "Sir Bram"];

  it.each([
    "Mira",
    "Mira HP",
    "Mira HP lots",
    "Mira item Rope",
    "Mira item Rope 2",
    "Mira note = x",
  ])("explains %j", (args) => {
    expect(parseTrack(args, names).kind).toBe("error");
  });

  it("shows trackers with no arguments", () => {
    expect(parseTrack("  ", names)).toEqual({ kind: "show" });
  });

  it("reads meters, notes and items", () => {
    expect(parseTrack("Mira HP 12/20", names)).toEqual({
      kind: "set",
      who: "Mira",
      meter: "HP",
      value: 12,
      max: 20,
    });
    expect(parseTrack("Mira HP -3", names)).toEqual({
      kind: "add",
      who: "Mira",
      meter: "HP",
      delta: -3,
    });
    expect(parseTrack("Mira note Mood = wary", names)).toEqual({
      kind: "note",
      who: "Mira",
      label: "Mood",
      text: "wary",
    });
    expect(parseTrack("Mira item Old rope +2", names)).toEqual({
      kind: "item",
      who: "Mira",
      item: "Old rope",
      delta: 2,
    });
  });

  it("knows names with spaces from the story", () => {
    expect(parseTrack("Sir Bram HP +1", names)).toEqual({
      kind: "add",
      who: "Sir Bram",
      meter: "HP",
      delta: 1,
    });
  });
});
