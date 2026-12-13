import { describe, expect, it } from "vitest";
import { describeRoll, parseDice, roll, secureRandomInt } from "../src/dice.js";

function spec(notation: string, mode?: "advantage" | "disadvantage") {
  const parsed = parseDice(notation, mode);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.spec;
}
const fixed = (...values: number[]) => {
  let at = 0;
  return () => values[at++] ?? 0;
};

describe("parseDice", () => {
  it.each([
    "",
    "   ",
    "hello",
    "2d",
    "d1",
    "0d6",
    "101d6",
    "1d1001",
    "2d6+",
    "2d6++3",
    "5",
    "+3",
    "4d6kh5",
    "4d6dl4",
    "3d6kh0",
    "2d6 2d6",
    "1d20+1d20+1d20+1d20+1d20+1d20+1d20+1d20+1d20+1d20+1d20",
    "100d6+100d6+1d6",
    "1d6+100001",
    `1d6+${"1".repeat(200)}`,
  ])("refuses %j", (notation) => {
    expect(parseDice(notation).ok).toBe(false);
  });

  it("explains refusals in plain words", () => {
    const parsed = parseDice("banana");
    expect(parsed.ok ? "" : parsed.error).toContain("2d6+3");
  });

  it("reads common notation", () => {
    expect(spec("2d6+3").text).toBe("2d6+3");
    expect(spec(" 2D6 - 1 ").text).toBe("2d6-1");
    expect(spec("d20").text).toBe("1d20");
    expect(spec("d%").text).toBe("1d%");
    expect(spec("4d6kh3").text).toBe("4d6kh3");
    expect(spec("4d6dl1").text).toBe("4d6dl1");
  });

  it("turns advantage and disadvantage into two d20", () => {
    expect(spec("d20", "advantage").text).toBe("2d20kh1");
    expect(spec("d20+5 disadvantage").text).toBe("2d20kl1+5");
    expect(spec("1d20 adv").text).toBe("2d20kh1");
  });

  it("only allows advantage on one d20", () => {
    expect(parseDice("2d6", "advantage").ok).toBe(false);
    expect(parseDice("2d20 adv").ok).toBe(false);
  });
});

describe("roll", () => {
  it("adds the dice and the bonus", () => {
    const result = roll(spec("2d6+3"), fixed(3, 4));
    expect(result.total).toBe(12);
    expect(describeRoll(result)).toBe("2d6+3: [4, 5] + 3 = 12");
  });

  it("subtracts", () => {
    expect(roll(spec("1d6-2"), fixed(0)).total).toBe(-1);
  });

  it("keeps the highest and shows what was dropped", () => {
    const result = roll(spec("4d6kh3"), fixed(4, 0, 5, 2));
    expect(result.total).toBe(5 + 6 + 3);
    expect(describeRoll(result)).toContain("dropped [1]");
  });

  it("drops the lowest", () => {
    expect(roll(spec("3d6dl1"), fixed(0, 5, 2)).total).toBe(6 + 3);
  });

  it("takes the better d20 with advantage and the worse with disadvantage", () => {
    expect(roll(spec("d20", "advantage"), fixed(4, 14)).total).toBe(15);
    expect(roll(spec("d20", "disadvantage"), fixed(4, 14)).total).toBe(5);
  });

  it("rolls percentile dice", () => {
    expect(roll(spec("d%"), fixed(99)).total).toBe(100);
  });

  it("stays within range with the real random source", () => {
    const parsed = spec("100d6");
    for (let i = 0; i < 20; i++) {
      const { total } = roll(parsed);
      expect(total).toBeGreaterThanOrEqual(100);
      expect(total).toBeLessThanOrEqual(600);
    }
  });
});

describe("secureRandomInt", () => {
  it("covers every side of a die and nothing else", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 600; i++) seen.add(secureRandomInt(6));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
