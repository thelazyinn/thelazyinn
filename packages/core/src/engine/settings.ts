import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { ModelRef } from "./ai.js";

export const READING_FONTS = [
  "lora",
  "merriweather",
  "inter",
  "plus-jakarta-sans",
  "outfit",
  "space-grotesk",
  "patrick-hand",
  "caveat",
  "system",
] as const;
export type ReadingFont = (typeof READING_FONTS)[number];

/** Choices that travel with a backup and will sync one day. */
export type SharedSettings = {
  mainModel: ModelRef | null;
  helperModel: ModelRef | null;
  defaultPresetId: string | null;
  defaultPersonaId: string | null;
  themeId: string | null;
  mode: "system" | "light" | "dark";
  readingFont: ReadingFont;
  autoTitles: boolean;
  addonOrder: string[];
  addonSlots: Record<string, string>;
};

/** Choices that belong to this device. */
export type DeviceSettings = {
  textSize: number;
  acceptedNotice: boolean;
  finishedSetup: boolean;
  lastBackupAt: number | null;
  notifyReplies: boolean;
  checkUpdates: boolean;
  closeToTray: boolean;
};

export type Settings = SharedSettings & DeviceSettings;

const SHARED: SharedSettings = {
  mainModel: null,
  helperModel: null,
  defaultPresetId: null,
  defaultPersonaId: null,
  themeId: null,
  mode: "system",
  readingFont: "lora",
  autoTitles: true,
  addonOrder: [],
  addonSlots: {},
};
const DEVICE: DeviceSettings = {
  textSize: 17,
  acceptedNotice: false,
  finishedSetup: false,
  lastBackupAt: null,
  notifyReplies: false,
  checkUpdates: false,
  closeToTray: true,
};

type Row = { key: string; valueJson: string };

export async function readSettings(store: Store): Promise<Settings> {
  const rows = [
    ...(await store.all<Row>("SELECT key, valueJson FROM settings")),
    ...(await store.all<Row>("SELECT key, valueJson FROM device_settings")),
  ];
  const saved = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.valueJson)]));
  const all = { ...SHARED, ...DEVICE };
  return Object.fromEntries(
    Object.entries(all).map(([key, value]) => [key, key in saved ? saved[key] : value]),
  ) as Settings;
}

export function settingsStatements(store: Store, changes: Partial<Settings>): SqlStatement[] {
  return Object.entries(changes)
    .filter(([key, value]) => value !== undefined && (key in SHARED || key in DEVICE))
    .map(([key, value]) => ({
      sql: `INSERT INTO ${key in DEVICE ? "device_settings" : "settings"} (key, valueJson, updatedAt) VALUES (?, ?, ?)
            ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
      params: [key, JSON.stringify(value), store.now()],
    }));
}
