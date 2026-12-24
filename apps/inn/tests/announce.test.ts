import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAnnouncer } from "../src/screens/addons/announce";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("tells once when a value has changed and settled, and stays quiet when it ends where it began", () => {
  let mode = "light";
  const told: string[] = [];
  const announcer = makeAnnouncer(
    () => mode,
    (value) => told.push(value),
  );
  announcer.check();
  vi.runAllTimers();
  expect(told).toEqual([]);

  mode = "dark";
  announcer.check();
  announcer.check();
  vi.runAllTimers();
  expect(told).toEqual(["dark"]);

  mode = "light";
  announcer.check();
  mode = "dark";
  announcer.check();
  vi.runAllTimers();
  expect(told).toEqual(["dark"]);

  mode = "light";
  announcer.check();
  announcer.stop();
  vi.runAllTimers();
  expect(told).toEqual(["dark"]);
});
