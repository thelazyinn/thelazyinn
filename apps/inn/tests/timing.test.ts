import { describe, expect, it } from "vitest";
import { milliseconds } from "../src/ui/timing";

describe("the times of index.css", () => {
  it("are the same however a build writes them", () => {
    expect(milliseconds("400ms")).toBe(400);
    expect(milliseconds(" .4s")).toBe(400);
    expect(milliseconds("1ms")).toBe(1);
    expect(milliseconds("")).toBe(0);
  });
});
