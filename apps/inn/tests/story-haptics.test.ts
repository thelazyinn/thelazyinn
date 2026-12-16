import { describe, expect, it } from "vitest";
import { beatFor } from "../src/screens/story/beats";

describe("beatFor", () => {
  it("stays still when only whitespace appeared", () => {
    expect(beatFor("  ", 0)).toBeNull();
  });

  it("stays still for short words", () => {
    for (const word of ["a ", "of ", "the "]) expect(beatFor(word, 0)).toBeNull();
  });

  it("taps harder and rests longer as words get longer", () => {
    const beats = ["door ", "lantern ", "observatory "].map((word) => beatFor(word, 0));
    expect(beats.map((beat) => beat?.pattern[0])).toEqual([5, 7, 9]);
    expect(beats.map((beat) => beat?.rest)).toEqual([276, 318, 374]);
  });

  it("counts letters, not punctuation around them", () => {
    expect(beatFor("*the* ", 0)).toBeNull();
  });

  it("varies the gap between words of the same length", () => {
    expect(beatFor("door ", 0)?.rest).not.toBe(beatFor("door ", 1)?.rest);
  });

  it("gets heavier from a word to a comma to a full stop to a paragraph", () => {
    const weights = ["door ", "door, ", "door. ", "door.\n\nThen"].map(
      (text) => beatFor(text, 0)?.weight,
    );
    expect(weights).toEqual([0, 1, 2, 3]);
  });

  it("treats a full stop inside closing quotes as a sentence end", () => {
    expect(beatFor("here.” ", 0)?.weight).toBe(2);
  });
});
