import { BUNDLED_ADDON_IDS } from "@thelazyinn/core";
import { expect, it } from "vitest";
import moodTracker from "../../../packages/addons/mood-tracker/manifest.json" with { type: "json" };
import { readManifest } from "../../../packages/core/src/addons/manifest";

it("brings the Mood Tracker, with an id only the app's own may have", () => {
  expect(BUNDLED_ADDON_IDS).toEqual([moodTracker.id]);
  expect(() => readManifest(moodTracker)).toThrow("come with the app");
  expect(readManifest(moodTracker, true).name).toBe("Mood Tracker");
});
