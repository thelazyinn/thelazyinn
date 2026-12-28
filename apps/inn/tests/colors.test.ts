import { describe, expect, it } from "vitest";
import { mixHex, toHex } from "../src/screens/settings/colors";

describe("mixing colours", () => {
  it("lays one over the other", () => {
    expect(mixHex("#000000", "#ffffff", 0)).toBe("#ffffff");
    expect(mixHex("#000000", "#ffffff", 1)).toBe("#000000");
    expect(mixHex("#ff0000", "#0000ff", 0.5)).toBe("#800080");
  });

  it("can read the colours the page is dimmed with", () => {
    expect(toHex("#000000")).toBe("#000000");
    expect(toHex("oklch(0.2 0.02 50)")).toMatch(/^#[0-9a-f]{6}$/);
  });
});
