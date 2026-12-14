import { describe, expect, it } from "vitest";
import { fitRect } from "../src/screens/addons/windowLogic";

describe("addon windows", () => {
  const app = { width: 800, height: 600 };

  it("leaves a window that fits where it is", () => {
    const rect = { x: 100, y: 80, width: 360, height: 380 };
    expect(fitRect(rect, app)).toEqual(rect);
  });

  it("moves a window back inside when the app got smaller", () => {
    expect(fitRect({ x: 688, y: 500, width: 360, height: 380 }, app)).toEqual({
      x: 432,
      y: 212,
      width: 360,
      height: 380,
    });
  });

  it("shrinks a window larger than the app", () => {
    expect(fitRect({ x: -50, y: -50, width: 2_000, height: 2_000 }, app)).toEqual({
      x: 8,
      y: 8,
      width: 784,
      height: 584,
    });
  });
});
