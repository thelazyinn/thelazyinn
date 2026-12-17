import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { PainterChoice, PictureSize } from "../pictures/types.js";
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

export const CHAT_STYLES = ["bubbles", "novel", "script"] as const;
export type ChatStyle = (typeof CHAT_STYLES)[number];

export const UI_SCALES = ["compact", "default", "relaxed"] as const;
export type UiScale = (typeof UI_SCALES)[number];

export const CONVERSATION_WIDTHS = ["narrow", "default", "wide"] as const;
export type ConversationWidth = (typeof CONVERSATION_WIDTHS)[number];

export const STREAM_REVEALS = ["instant", "smooth", "paragraph"] as const;
export type StreamReveal = (typeof STREAM_REVEALS)[number];

export const STORY_TYPOGRAPHY_DEFAULTS = {
  textSize: 15,
  lineHeight: 1.7,
  paragraphGap: 0.75,
  conversationWidth: "default" as ConversationWidth,
} as const;

export const STORY_TYPOGRAPHY_BOUNDS = {
  textSize: { min: 13, max: 24, step: 1 },
  lineHeight: { min: 0.5, max: 2, step: 0.05 },
  paragraphGap: { min: 0.25, max: 1.25, step: 0.05 },
} as const;

/** Choices that travel with a backup and will sync one day. */
export type SharedSettings = {
  mainModel: ModelRef | null;
  helperModel: ModelRef | null;
  defaultPresetId: string | null;
  defaultPersonaId: string | null;
  themeId: string | null;
  mode: "system" | "light" | "dark";
  uiFont: ReadingFont;
  readingFont: ReadingFont;
  chatStyle: ChatStyle;
  autoTitles: boolean;
  addonOrder: string[];
  addonSlots: Record<string, string>;
  takeoverAddonId: string | null;
  /** "builtin" or "addon:<addonId>:<providerId>". */
  pictureWriter: string;
  /** The model the built-in writer uses; null uses the helper model, else the main one. */
  pictureWriterModel: ModelRef | null;
  picturePainter: PainterChoice | null;
  pictureSize: PictureSize;
  pictureStyle: string;
};

/** Choices that belong to this device. */
export type DeviceSettings = {
  uiScale: UiScale;
  textSize: number;
  lineHeight: number;
  paragraphGap: number;
  conversationWidth: ConversationWidth;
  streamReveal: StreamReveal;
  vibration: "off" | "subtle" | "organic";
  acceptedNotice: boolean;
  showMatureContent: boolean;
  autoLoadCardImages: boolean;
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
  uiFont: "plus-jakarta-sans",
  readingFont: "lora",
  chatStyle: "bubbles",
  autoTitles: true,
  addonOrder: [],
  addonSlots: {},
  takeoverAddonId: null,
  pictureWriter: "builtin",
  pictureWriterModel: null,
  picturePainter: null,
  pictureSize: "portrait",
  pictureStyle: "",
};
const DEVICE: DeviceSettings = {
  uiScale: "default",
  textSize: STORY_TYPOGRAPHY_DEFAULTS.textSize,
  lineHeight: STORY_TYPOGRAPHY_DEFAULTS.lineHeight,
  paragraphGap: STORY_TYPOGRAPHY_DEFAULTS.paragraphGap,
  conversationWidth: STORY_TYPOGRAPHY_DEFAULTS.conversationWidth,
  streamReveal: "smooth",
  vibration: "organic",
  acceptedNotice: true,
  showMatureContent: false,
  autoLoadCardImages: false,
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
