import { describe, expect, it } from "vitest";
import { scriptColumn } from "../src/screens/story/scriptColumn";

const ems = (names: string[]) => Number(/\* ([\d.]+)\)/.exec(scriptColumn(names))?.[1]);

describe("the column of names in a script", () => {
  it("follows the longest name in the story", () => {
    expect(ems(["You", "Aiko"])).toBeCloseTo(2.48);
    expect(ems(["You", "Aiko", "Professor Wren"])).toBeGreaterThan(8);
  });

  it("gives square letters more room", () => {
    expect(ems(["あいこ"])).toBeGreaterThan(ems(["Aik"]));
  });

  it("still has a width before anyone is in the story", () => {
    expect(scriptColumn([])).toBe("clamp(3rem, calc(var(--inn-text-size) * 0.00), 8.5rem)");
  });
});
