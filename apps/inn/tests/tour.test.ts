import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePlace } from "../src/lib/nav";
import { readTips } from "../src/lib/tips";
import { nextPage, readStep, TOUR, whereIs } from "../src/lib/tour";
import { STARTERS } from "../src/screens/story/starters";
import { between, placeCard } from "../src/screens/tour/placing";

const at = (step: number, address: string) => whereIs(step, parsePlace(address));

describe("the tour", () => {
  const step = (mark: string) => TOUR.findIndex(({ marks }) => marks.includes(mark));

  it("knows its page, however the address is written", () => {
    expect(at(step("connect"), "#/settings/connections")).toBe("here");
    expect(at(step("main-model"), "#/settings/models")).toBe("here");
    expect(at(step("decision-model"), "#/settings/models/stories")).toBe("here");
    expect(at(step("shelves"), "#/library")).toBe("here");
    expect(at(step("starters"), "")).toBe("here");
  });

  it("knows that settings open on the connections where there is room for both", () => {
    const settings = parsePlace("#/settings");
    expect(whereIs(step("connect"), settings, true)).toBe("here");
    expect(whereIs(step("connect"), settings, false)).toBe("elsewhere");
  });

  it("goes along when someone opens the next page by themselves", () => {
    expect(at(step("connect"), "#/settings/models")).toBe("next");
    expect(at(step("main-model"), "#/library")).toBe("next");
    expect(nextPage(step("main-model"))).toBe(step("shelves"));
    expect(at(step("starters"), "#/library")).toBe("elsewhere");
  });

  it("waits while someone looks elsewhere, and stays out of an open story", () => {
    expect(at(0, "#/discover")).toBe("elsewhere");
    expect(at(step("shelves"), "#/library/characters/new")).toBe("elsewhere");
    expect(at(step("main-model"), "#/settings/connections")).toBe("elsewhere");
    expect(at(step("main-model"), "#/story/abc")).toBe("in a story");
  });

  it("goes on where it was, and ignores what it can't read", () => {
    expect(readStep("3")).toBe(3);
    for (const wrong of [null, "", "x", "-1", "1.5", String(TOUR.length)]) {
      expect(readStep(wrong)).toBeNull();
    }
  });

  it("points only at marks that some screen has", () => {
    const root = new URL("../src/", import.meta.url);
    const code = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => readFileSync(new URL(name, root), "utf8"))
      .join("\n");
    for (const mark of TOUR.flatMap(({ marks }) => marks)) {
      expect(code, mark).toMatch(new RegExp(`(data-)?tour="${mark}"`));
    }
  });
});

describe("where the tour's card goes", () => {
  const phone = { width: 400, height: 800, bottom: 104 };
  const box = (top: number, height: number) => ({ top, height, left: 20, width: 360 });

  it("prefers the room under what it points at, then above", () => {
    expect(placeCard(box(100, 100), 200, phone).top).toBe(212);
    expect(placeCard(box(500, 100), 200, phone).top).toBe(288);
  });

  it("stays over the tab bar when neither fits", () => {
    expect(placeCard(box(80, 700), 200, phone).top).toBe(496);
    expect(placeCard(null, 200, phone).top).toBe(496);
  });

  it("goes beside what it points at on a phone held sideways", () => {
    const sideways = { width: 844, height: 390, bottom: 16 };
    const button = { top: 180, left: 510, width: 160, height: 50 };
    const { left, top, isCovering } = placeCard(button, 215, sideways);
    expect(left + 352).toBeLessThanOrEqual(button.left);
    expect(top + 215).toBeLessThanOrEqual(390 - 16);
    expect(isCovering).toBe(false);
    // Out of sight, so the page has to scroll first.
    expect(placeCard({ ...button, top: 420 }, 215, sideways).isCovering).toBe(true);
  });

  it("stays on the screen beside a small control at the edge", () => {
    const { left } = placeCard({ top: 60, left: 360, width: 30, height: 30 }, 200, phone);
    expect(left).toBe(36);
  });
});

describe("the frame on its way", () => {
  it("starts at the old place and ends at the new one", () => {
    const from = { top: 0, left: 0, width: 10, height: 10 };
    const to = { top: 100, left: 50, width: 30, height: 20 };
    expect(between(from, to, 0)).toEqual(from);
    expect(between(from, to, 1)).toEqual(to);
    expect(between(from, to, 0.5)).toEqual({ top: 50, left: 25, width: 20, height: 15 });
  });
});

describe("tips", () => {
  it("wait only where they were offered, and until they are closed", () => {
    expect(readTips(null)).toEqual([]);
    expect(readTips("voice,gone,pictures")).toEqual(["pictures", "voice"]);
  });
});

describe("the starter characters", () => {
  it("are ready to chat", () => {
    expect(STARTERS.length).toBeGreaterThanOrEqual(2);
    for (const { character } of STARTERS) {
      expect(character.name.trim()).not.toBe("");
      expect(character.greetings.length).toBeGreaterThan(0);
      expect(character.description).not.toBe("");
    }
  });
});
