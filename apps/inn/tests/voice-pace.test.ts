import { describe, expect, it } from "vitest";
import { createPace } from "../src/screens/voice/pace";

/** Which frames of a display are drawn on, as times in milliseconds. */
const drawnOn = (hertz: number, seconds: number, shake = 0) => {
  const pace = createPace();
  const drawn: number[] = [];
  for (let frame = 0; frame < hertz * seconds; frame += 1) {
    const at = 5000 + (frame * 1000) / hertz + (frame % 2 ? shake : -shake);
    if (pace.isDue(at)) drawn.push(at);
  }
  return { drawn, isFast: pace.isFast() };
};

describe("the pace of voice mode", () => {
  it.each([90, 120, 144, 240])("draws 60 frames a second on a display with %i", (hertz) => {
    const { drawn, isFast } = drawnOn(hertz, 10);
    expect(drawn.length / 10).toBeGreaterThan(56);
    expect(drawn.length / 10).toBeLessThan(61);
    expect(isFast).toBe(true);
  });

  it("draws on every second frame of a display with 120, without a hitch", () => {
    const { drawn } = drawnOn(120, 10, 0.4);
    const gaps = drawn.slice(1).map((at, index) => at - (drawn[index] ?? 0));
    expect(Math.max(...gaps)).toBeLessThan(18);
    expect(Math.min(...gaps)).toBeGreaterThan(15);
  });

  it.each([30, 59.94, 60, 60.05])("leaves out no frame of a display with %d", (hertz) => {
    const { drawn, isFast } = drawnOn(hertz, 60, 0.4);
    expect(drawn.length).toBe(Math.ceil(hertz * 60));
    expect(isFast).toBe(false);
  });

  it("goes on at once after a while in another tab", () => {
    const pace = createPace();
    expect(pace.isDue(0)).toBe(true);
    expect(pace.isDue(90_000)).toBe(true);
    expect(pace.isDue(90_008)).toBe(false);
    expect(pace.isDue(90_016.7)).toBe(true);
  });
});
