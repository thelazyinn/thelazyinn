import { describe, expect, it } from "vitest";
import {
  CENTER,
  corner,
  curves,
  dragFrom,
  fitted,
  MAP,
  onMap,
  RADIUS,
  valueAt,
} from "../src/frames/geometry.js";

describe("the hexagon", () => {
  it("puts the first corner straight up", () => {
    expect(corner(0, 6, 100)).toEqual({ x: CENTER.x, y: CENTER.y - RADIUS });
    expect(corner(0, 6, 0)).toEqual(CENTER);
  });

  it("reads back the value a corner was drawn at", () => {
    for (let i = 0; i < 6; i += 1) expect(valueAt(corner(i, 6, 42), i, 6)).toBe(42);
  });

  it("keeps a finger beyond the edge, or on the far side, within 0 and 100", () => {
    expect(valueAt({ x: CENTER.x, y: -500 }, 0, 6)).toBe(100);
    expect(valueAt({ x: CENTER.x, y: 500 }, 0, 6)).toBe(0);
  });
});

describe("a finger on a corner", () => {
  it("changes nothing by only touching it, however far off its middle", () => {
    const follow = dragFrom({ x: 10, y: 10 }, 7);
    expect(follow({ x: 10, y: 10 }, 51)).toBeUndefined();
    expect(follow({ x: 12, y: 12 }, 53)).toBeUndefined();
  });

  it("moves the corner by as much as the finger, and keeps hold when it comes back", () => {
    const follow = dragFrom({ x: 10, y: 10 }, 7);
    expect(follow({ x: 10, y: 2 }, 61)).toBe(54);
    expect(follow({ x: 10, y: 10 }, 51)).toBe(44);
    expect(follow({ x: 10, y: 90 }, 0)).toBe(0);
  });
});

describe("the mood map", () => {
  it("has pleasant on the right and intense on top, and keeps the ends inside", () => {
    const top = onMap({ x: 1, y: 1 });
    const low = onMap({ x: -1, y: -1 });
    expect(top.x).toBeGreaterThan(low.x);
    expect(top.y).toBeLessThan(low.y);
    expect(top.x).toBeLessThan(MAP.right);
    expect(low.y).toBeLessThan(MAP.bottom);
  });

  it("draws one piece between each two moods", () => {
    expect(curves([])).toEqual([]);
    expect(curves([CENTER])).toEqual([]);
    expect(curves([CENTER, onMap({ x: 1, y: 0 }), onMap({ x: 0, y: 1 })])).toHaveLength(2);
  });
});

it("makes a long name fit: smaller first, then cut short", () => {
  const measure = (text: string) => text.length * 6;
  expect(fitted("Trust", 55, 11.5, measure)).toEqual({ text: "Trust", size: 11.5 });
  const smaller = fitted("Confidence", 55, 11.5, measure);
  expect(smaller).toEqual({ text: "Confidence", size: 10.5 });
  const cut = fitted("Vulnerable and brave", 55, 11.5, measure);
  expect(cut.text).toMatch(/^Vulnerab.*…$/);
  expect((measure(cut.text) * cut.size) / 11.5).toBeLessThanOrEqual(55);
});
