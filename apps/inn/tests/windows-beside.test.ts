import { describe, expect, it } from "vitest";
import { type Beside, placeBeside, sideForNew, sideUnder } from "../src/screens/addons/windowLogic";

const stage = { x: 400, y: 52, width: 1520, height: 900 };
const laptop = { ...stage, width: 960 };
const win = (key: string, side: Beside["side"], more: Partial<Beside> = {}): Beside => ({
  key,
  side,
  y: 0,
  width: 320,
  height: 300,
  ...more,
});

describe("windows beside the story", () => {
  it("uses the empty space and leaves the story where it is", () => {
    const { rects, room } = placeBeside(stage, 736, [win("a", "right"), win("b", "left")]);
    expect(room).toEqual({ left: 0, right: 0 });
    expect(rects.get("a")).toEqual({ x: 1584, y: 68, width: 320, height: 300 });
    expect(rects.get("b")).toEqual({ x: 416, y: 68, width: 320, height: 300 });
  });

  it("slims down to the empty space, unless it was pulled wider", () => {
    const wide = { ...stage, width: 1320 };
    const slim = placeBeside(wide, 736, [win("a", "right")]);
    expect(slim.room.right).toBe(0);
    expect(slim.rects.get("a")?.width).toBe(260);
    const pulled = placeBeside(wide, 736, [win("a", "right", { isSized: true })]);
    expect(pulled.room.right).toBe(352);
  });

  it("moves the story over when the space beside it is too narrow", () => {
    const { rects, room } = placeBeside(laptop, 736, [win("a", "right")]);
    expect(room).toEqual({ left: 0, right: 352 });
    expect(rects.get("a")?.x).toBe(1024);
  });

  it("gets narrower before it covers words, and only then lies over them", () => {
    const both = [win("a", "right"), win("b", "left")];
    expect(placeBeside({ ...stage, width: 1100 }, 736, both).room).toEqual({
      left: 272,
      right: 272,
    });
    expect(placeBeside({ ...stage, width: 700 }, 736, both).room).toEqual({ left: 0, right: 0 });
  });

  it("stacks one side in order, and shares the height when it's short", () => {
    const { rects } = placeBeside(stage, 736, [
      win("low", "right", { y: 500, height: 600 }),
      win("high", "right", { y: 100, height: 600 }),
    ]);
    const high = rects.get("high");
    const low = rects.get("low");
    expect(high?.y).toBe(68);
    expect(low?.y).toBe(68 + (high?.height ?? 0) + 12);
    expect((low?.y ?? 0) + (low?.height ?? 0)).toBeLessThanOrEqual(52 + 900 - 16);
  });

  it("keeps every window on the screen, and its title in reach", () => {
    const low = { ...stage, height: 600 };
    const many = [0, 1, 2, 3, 4, 5].map((y) => win(`w${y}`, "right", { y }));
    const rects = [...placeBeside(low, 736, many).rects.values()];
    for (const [i, rect] of rects.entries()) {
      expect(rect.y + rect.height).toBeLessThanOrEqual(low.y + low.height - 16);
      if (i > 0) expect(rect.y - (rects[i - 1]?.y ?? 0)).toBeGreaterThanOrEqual(44);
    }
  });

  it("fills the right side first", () => {
    expect(sideForNew(stage, 300, [])).toBe("right");
    expect(sideForNew(stage, 300, [win("a", "right")])).toBe("right");
    expect(sideForNew(stage, 300, [win("a", "right"), win("b", "right")])).toBe("left");
  });

  it("joins a side when dropped there, and stays free over the story", () => {
    const rect = { x: 900, y: 200, width: 320, height: 300 };
    expect(sideUnder(rect, stage, 736)).toBeNull();
    expect(sideUnder({ ...rect, x: 1700 }, stage, 736)).toBe("right");
    expect(sideUnder({ ...rect, x: 410 }, stage, 736)).toBe("left");
    expect(sideUnder({ ...rect, x: 1045 }, laptop, 736)).toBe("right");
  });
});
