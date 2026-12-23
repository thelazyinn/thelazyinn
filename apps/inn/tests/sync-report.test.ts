import { describe, expect, it } from "vitest";
import { reportPoint } from "../../counter/src/index.js";
import {
  changesRange,
  isReporting,
  makeReport,
  setReporting,
  takeTurn,
} from "../src/lib/syncReport";

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe("the daily sync report", () => {
  it("is on until the person turns it off, and stays off", () => {
    const store = memory();
    expect(isReporting(store)).toBe(true);
    setReporting(false, store);
    expect(isReporting(store)).toBe(false);
    expect(takeTurn(NOW, store)).toBe(false);
    expect(takeTurn(NOW + 2 * DAY, store)).toBe(false);
    setReporting(true, store);
    expect(takeTurn(NOW, store)).toBe(true);
  });

  it("is not sent when the choice can't be read", () => {
    const broken = () => {
      throw new Error("Storage is blocked");
    };
    const store = { getItem: broken, setItem: broken, removeItem: broken };
    expect(isReporting(store)).toBe(false);
    expect(takeTurn(NOW, store)).toBe(false);
  });

  it("goes at most once a day", () => {
    const store = memory();
    expect(takeTurn(NOW, store)).toBe(true);
    expect(takeTurn(NOW + DAY - 1, store)).toBe(false);
    expect(takeTurn(NOW + DAY, store)).toBe(true);
  });

  it("holds a range and not a number of changes, and the counter takes it as it is", () => {
    const facts = { storage: "drive", devices: 14, changesToday: 57 };
    const report = makeReport(facts, "0.4.0", { app: "web", os: "mac" });
    expect(report).toEqual({
      storage: "drive",
      devices: 9,
      changes: "11-100",
      version: "0.4.0",
      app: "web",
      system: "mac",
    });
    for (const count of [0, 1, 10, 11, 100, 101, 1000, 1001]) {
      expect(reportPoint({ ...report, changes: changesRange(count) })).toBeDefined();
    }
  });
});
