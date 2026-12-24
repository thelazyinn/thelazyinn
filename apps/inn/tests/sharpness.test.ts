import { describe, expect, it } from "vitest";
import { createSharpness } from "../src/screens/voice/sharpness";

const run = (sharpness: ReturnType<typeof createSharpness>, gap: number, seconds: number) => {
  let value = sharpness.next(gap);
  for (let time = gap; time < seconds; time += gap) value = sharpness.next(gap);
  return value;
};

describe("how sharp the light is", () => {
  it("stays full through a hiccup and a while in another tab", () => {
    const sharpness = createSharpness();
    run(sharpness, 1 / 120, 3);
    for (let at = 0; at < 8; at += 1) sharpness.next(0.12);
    expect(run(sharpness, 1 / 120, 1)).toBe(1);
    for (let at = 0; at < 5; at += 1) expect(sharpness.next(90)).toBe(1);
  });

  it("gets softer while the chip can't keep up, but not below half", () => {
    const sharpness = createSharpness();
    expect(run(sharpness, 0.05, 3)).toBe(0.8);
    expect(run(sharpness, 0.05, 60)).toBeGreaterThanOrEqual(0.5);
  });

  it("comes back once frames are quick again, and waits longer each time that fails", () => {
    const sharpness = createSharpness();
    run(sharpness, 0.05, 3);
    expect(run(sharpness, 1 / 60, 25)).toBe(1);
    expect(run(sharpness, 0.05, 3)).toBe(0.8);
    expect(run(sharpness, 1 / 60, 25)).toBe(0.8);
  });

  it("comes back as soon after a long slow spell as after a short one", () => {
    const [short, long] = [createSharpness(), createSharpness()];
    run(short, 0.04, 20);
    run(long, 0.04, 300);
    run(short, 1 / 120, 170);
    expect(run(long, 1 / 120, 170)).toBeCloseTo(run(short, 1 / 120, 0));
    expect(run(long, 1 / 120, 1)).toBeGreaterThan(0.75);
  });
});
