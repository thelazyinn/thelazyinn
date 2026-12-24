import { describe, expect, it } from "vitest";
import { frameStretch } from "../src/addons/frame-size.js";

describe("frameStretch", () => {
  it("leaves a frame alone that sees its real size", () => {
    expect(frameStretch({ given: 372, seen: 372, now: 1 })).toBe(1);
    expect(frameStretch({ given: 371.6, seen: 372, now: 1 })).toBe(1);
  });

  it("stretches a frame that sees less than it was given, and keeps it there", () => {
    expect(frameStretch({ given: 372, seen: 248, now: 1 })).toBeCloseTo(1.5);
    // Once stretched it was given more, and sees what its place really is.
    expect(frameStretch({ given: 558, seen: 372, now: 1.5 })).toBe(1.5);
  });

  it("never makes a frame smaller, since that cuts off what it draws", () => {
    expect(frameStretch({ given: 372, seen: 744, now: 1 })).toBe(1);
    expect(frameStretch({ given: 558, seen: 1116, now: 1.5 })).toBe(1);
  });

  it("goes back when the preview ends", () => {
    expect(frameStretch({ given: 558, seen: 558, now: 1.5 })).toBe(1);
  });

  it("keeps what it had while the frame is hidden or says nonsense", () => {
    for (const [given, seen] of [
      [0, 372],
      [372, 0],
      [372, Number.NaN],
      [372, "372"],
      [372, 1],
    ] as const) {
      expect(frameStretch({ given, seen, now: 1.5 })).toBe(1.5);
    }
  });
});
