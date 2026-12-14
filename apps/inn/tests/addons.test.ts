import type { Manifest } from "@thelazyinn/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeGate, noticeText, Throttle } from "../src/screens/addons/notices";
import {
  collectInputs,
  emptyValue,
  type InputView,
  percent,
  reconcile,
  valuesOf,
} from "../src/screens/addons/viewLogic";
import { moveId, permissionLines } from "../src/screens/addons/words";

const text = (name: string, value?: string): InputView => ({
  type: "input",
  name,
  label: name,
  kind: "text",
  ...(value !== undefined && { value }),
});
const view = (...children: InputView[]) => ({ type: "column" as const, children });

describe("addon inputs", () => {
  it("keeps what the user typed when the addon draws again with the same value", () => {
    const first = reconcile({}, collectInputs(view(text("name", "Ann"))));
    const typed = { ...first, name: { seen: first.name?.seen ?? "", value: "Anna" } };
    const again = reconcile(typed, collectInputs(view(text("name", "Ann"))));
    expect(again).toBe(typed);
    expect(valuesOf(again, collectInputs(view(text("name", "Ann"))))).toEqual({ name: "Anna" });
  });

  it("resets a field only when the addon's value changed", () => {
    const first = reconcile({}, collectInputs(view(text("a", "x"), text("b", "y"))));
    const typed = {
      ...first,
      a: { seen: first.a?.seen ?? "", value: "typed" },
      b: { seen: first.b?.seen ?? "", value: "mine" },
    };
    const next = reconcile(typed, collectInputs(view(text("a", "new"), text("b", "y"))));
    expect(next.a?.value).toBe("new");
    expect(next.b?.value).toBe("mine");
  });

  it("finds inputs in nested views and gives empty values by kind", () => {
    const nested = {
      type: "card" as const,
      children: [{ type: "row" as const, children: [text("deep")] }],
    };
    expect(collectInputs(nested).map((i) => i.name)).toEqual(["deep"]);
    expect(emptyValue({ ...text("t"), kind: "toggle" })).toBe(false);
    expect(emptyValue({ ...text("t"), kind: "file" })).toBeNull();
  });

  it("clamps meters", () => {
    expect(percent(5, 10)).toBe(50);
    expect(percent(20, 10)).toBe(100);
    expect(percent(1, 0)).toBe(0);
  });
});

describe("panel messages", () => {
  it("refuses over 1 MB and over 100 a second", () => {
    let now = 0;
    const gate = makeGate(() => now);
    expect(gate("x".repeat(1024 ** 2 + 1))).toBe(false);
    expect(gate({})).toBe(false);
    const passed = Array.from({ length: 101 }, () => gate("{}")).filter(Boolean).length;
    expect(passed).toBe(100);
    now = 1_500;
    expect(gate("{}")).toBe(true);
  });
});

describe("notices", () => {
  it("shows the same notice once a minute", () => {
    let now = 0;
    const throttle = new Throttle(60_000, () => now);
    expect(throttle.allows("a:ADDON_FAILED")).toBe(true);
    expect(throttle.allows("a:ADDON_FAILED")).toBe(false);
    expect(throttle.allows("b:ADDON_FAILED")).toBe(true);
    now = 61_000;
    expect(throttle.allows("a:ADDON_FAILED")).toBe(true);
  });

  it("has friendly words, and none for unknown codes", () => {
    expect(noticeText("ADDON_TURNED_OFF", "Dice")).toContain("Dice");
    expect(noticeText("ADDON_SOMETHING", "Dice")).toBeUndefined();
  });
});

describe("install words", () => {
  const manifest = {
    permissions: ["story.read", "network"],
    hosts: ["api.example.com"],
    tools: [{ name: "t", label: "Look up", description: "d" }],
    slots: ["memory"],
    frames: [],
    requires: [{ id: "other.pack", version: "^1.0.0" }],
  } as unknown as Manifest;

  it("lists everything the addon may do in plain words", () => {
    const lines = permissionLines(manifest).join("\n");
    expect(lines).toContain("Read the stories you open");
    expect(lines).toContain("api.example.com");
    expect(lines).toContain("Look up");
    expect(lines).toContain("what the AI remembers");
    expect(lines).toContain("other.pack");
  });

  it("warns about frames of its own", () => {
    const own = {
      permissions: [],
      hosts: [],
      tools: [],
      slots: [],
      frames: [{ id: "board", file: "board.js" }],
      requires: [],
    };
    expect(permissionLines(own as unknown as Manifest).join()).toContain("aren't listed");
  });

  it("moves an addon up or down in order", () => {
    expect(moveId(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});

afterEach(() => vi.unstubAllGlobals());
