import type { PresetV1 } from "@thelazyinn/sdk";
import hearthsideDefaultRaw from "./hearthside-default.json" with { type: "json" };
import { PresetV1Schema } from "./schema.js";

/** Built-in Hearthside Default preset parsed against Core's canonical schema. */
export const HEARTHSIDE_DEFAULT_PRESET: PresetV1 = PresetV1Schema.parse(hearthsideDefaultRaw);

/** Returns all built-in presets shipped with Core. */
export function getBuiltInPresets(): readonly PresetV1[] {
  return [HEARTHSIDE_DEFAULT_PRESET];
}
