import { describe, expect, it } from "vitest";
import { fitWithin } from "../src/engine/pictures.js";

describe("fitWithin", () => {
  it("shrinks the longest side to the limit and keeps the shape", () => {
    expect(fitWithin(4096, 2048, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fitWithin(1000, 3000, 1500)).toEqual({ width: 500, height: 1500 });
  });
  it("never makes a picture larger, or smaller than one pixel", () => {
    expect(fitWithin(300, 200, 1024)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(10_000, 1, 100)).toEqual({ width: 100, height: 1 });
  });
});
