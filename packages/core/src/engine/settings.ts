import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { PictureRate } from "../pictures/moment.js";
import type { PainterChoice, PictureSize } from "../pictures/types.js";
import { SOUND_SECTIONS, type SoundSection } from "../sounds/pack.js";
import type { Generation, ModelRef } from "./ai.js";

export const READING_FONTS = [
  "literata",
  "merriweather",
  "nunito-sans",
  "inter",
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

export const REVEAL_LOOKS = ["focus", "rise", "ink", "ember"] as const;
export type RevealLook = (typeof REVEAL_LOOKS)[number];

export const STORY_TYPOGRAPHY_BOUNDS = {
  textSize: { min: 13, max: 36, step: 1 },
  lineHeight: { min: 0.5, max: 2, step: 0.05 },
  paragraphGap: { min: 0.25, max: 1.25, step: 0.05 },
} as const;

/** How loud one kind of sound is. */
export type SoundLevel = "off" | "soft" | "normal" | "loud";

export type WaveLook = "ribbons" | "glow" | "silk" | "prism";

/** Choices that travel with a backup and will sync one day. */
export type SharedSettings = {
  mainModel: ModelRef | null;
  helperModel: ModelRef | null;
  /** Picks from fixed options. Without one, the helper model does. */
  decisionModel: ModelRef | null;
  /** Small jobs of the helper model that can have a model of their own. */
  titleModel: ModelRef | null;
  tidyModel: ModelRef | null;
  /** Ask a small model about every card and persona that is added or edited. */
  checkCards: boolean;
  /** Set the default preset from the card when a story starts. */
  setUpStories: boolean;
  defaultPresetId: string | null;
  defaultPersonaId: string | null;
  themeId: string | null;
  mode: "system" | "light" | "dark";
  uiFont: ReadingFont;
  readingFont: ReadingFont;
  chatStyle: ChatStyle;
  autoTitles: boolean;
  addonOrder: string[];

  takeoverAddonId: string | null;
  /** Whether lorebooks are used at all. A story can also turn them off for itself. */
  loreIsOn: boolean;
  /** How many recent messages are searched for lorebook keywords. */
  loreDepth: number;
  loreWholeWords: boolean;
  /** Write chapters of a long story, so that nothing is lost when it no longer fits. */
  rememberStories: boolean;
  /** Writes them. Null uses the helper model, else the story's own. */
  memoryModel: ModelRef | null;
  /** The person agreed that the story's own model may write them. */
  memoryCostAccepted: boolean;
  /** The model the built-in writer uses; null uses the helper model, else the main one. */
  pictureWriterModel: ModelRef | null;
  picturePainter: PainterChoice | null;
  pictureSize: PictureSize;
  pictureStyle: string;
  /** How often the AI adds a picture, in stories where it may. */
  aiPictureRate: PictureRate;
  /** Reads aloud. Null leaves reading aloud off. */
  speechModel: ModelRef | null;
  /** The usual voice for each model that was used, by its voice set. */
  speechVoices: Record<string, string>;
  speechSpeed: number;
  /** What is read and dictated, such as `en`. Null lets the services find out. */
  voiceLanguage: string | null;
  /** Who reads when one voice reads the whole message: who wrote it, or the narrator. */
  oneVoice: "character" | "narrator";
  /** Leave out everything that nobody says. */
  readOnlyDialogue: boolean;
  /** One plain voice, or a script performed with feelings and as many voices as the model has. */
  readingStyle: "simple" | "performed";
  /** Writes the script. Null uses the helper model. */
  scriptModel: ModelRef | null;
  /** Writes down what the person says. */
  dictationModel: ModelRef | null;
  /** Finds the unusual words of a story. Null uses the helper model. */
  wordsModel: ModelRef | null;
  /** Tell it the story's names, where the model takes them. */
  dictationWords: boolean;
  /** Whether others may answer too before it is the person's turn again. */
  groupReplies: "one" | "voice" | "several";
  /** Start reading each new reply by itself. */
  readReplies: boolean;
  /** Voice mode's own models. Null uses the one that does this job everywhere else. */
  talkModel: ModelRef | null;
  talkSpeechModel: ModelRef | null;
  talkDictationModel: ModelRef | null;
  /** A narrator sets the scene between the lines of the characters. */
  talkNarrator: boolean;
  /** Put the narrator's words on the screen too. */
  talkShowsNarrator: boolean;
  /** Paint where the story is, very dim behind everything. */
  talkBackdrop: boolean;
  /** Paints the backdrops. Null uses the model for pictures. */
  talkPainter: ModelRef | null;
  /** Send after a pause, instead of when the microphone is tapped again. */
  talkSendsItself: boolean;
  /** Voice mode has background sounds and sound effects. They need a decision model. */
  talkSoundscape: boolean;
  backgroundLevel: SoundLevel;
  effectLevel: SoundLevel;
  /** The kinds of sounds beside the basic ones. A story gets those of them that fit it. */
  soundSections: SoundSection[];
};

/** Choices that belong to this device. */
export type DeviceSettings = {
  uiScale: UiScale;
  /** Null for these three means what is usual on this kind of device. */
  textSize: number | null;
  lineHeight: number | null;
  paragraphGap: number | null;
  conversationWidth: ConversationWidth;
  streamReveal: StreamReveal;
  /** How new words or paragraphs come in, when they don't just appear. */
  revealLook: RevealLook;
  vibration: "off" | "subtle" | "organic";
  acceptedNotice: boolean;
  showMatureContent: boolean;
  autoLoadCardImages: boolean;
  finishedSetup: boolean;
  lastBackupAt: number | null;
  notifyReplies: boolean;
  checkUpdates: boolean;
  closeToTray: boolean;
  /** Where the controls of a voice reading are: in the message, or floating above the message box. */
  readingControls: "message" | "box";
  /** How the moving wave looks while the app reads or listens. */
  waveLook: WaveLook;
  /** Small sounds when someone comes up, goes, or is cut off. */
  talkSounds: boolean;
  /** Whether all sounds were downloaded at once. `ask` until the person has chosen. */
  soundsKept: "ask" | "all" | "asYouPlay";
};

export type Settings = SharedSettings & DeviceSettings;

/** What one story can have its own way. Everything it leaves out follows the settings. */
const STORY_OWN = [
  "readingStyle",
  "oneVoice",
  "readReplies",
  "readOnlyDialogue",
  "voiceLanguage",
  "pictureStyle",
  "aiPictureRate",
  "talkNarrator",
  "groupReplies",
  "talkSoundscape",
  "backgroundLevel",
  "effectLevel",
  "soundSections",
  "rememberStories",
] as const satisfies readonly (keyof SharedSettings)[];
export type StoryOwn = Partial<Pick<SharedSettings, (typeof STORY_OWN)[number]>>;

const SHARED: SharedSettings = {
  mainModel: null,
  helperModel: null,
  decisionModel: null,
  titleModel: null,
  tidyModel: null,
  checkCards: true,
  setUpStories: true,
  defaultPresetId: null,
  defaultPersonaId: null,
  themeId: null,
  mode: "system",
  uiFont: "nunito-sans",
  readingFont: "literata",
  chatStyle: "bubbles",
  autoTitles: true,
  addonOrder: [],
  takeoverAddonId: null,
  loreIsOn: true,
  loreDepth: 4,
  loreWholeWords: true,
  rememberStories: true,
  memoryModel: null,
  memoryCostAccepted: false,
  pictureWriterModel: null,
  picturePainter: null,
  pictureSize: "portrait",
  pictureStyle: "",
  aiPictureRate: "sometimes",
  speechModel: null,
  speechVoices: {},
  speechSpeed: 1,
  voiceLanguage: null,
  oneVoice: "character",
  readOnlyDialogue: false,
  readingStyle: "simple",
  scriptModel: null,
  dictationModel: null,
  wordsModel: null,
  dictationWords: true,
  groupReplies: "several",
  readReplies: false,
  talkModel: null,
  talkSpeechModel: null,
  talkDictationModel: null,
  talkNarrator: true,
  talkShowsNarrator: false,
  talkBackdrop: false,
  talkPainter: null,
  talkSendsItself: false,
  talkSoundscape: false,
  backgroundLevel: "normal",
  effectLevel: "normal",
  soundSections: [...SOUND_SECTIONS],
};
const DEVICE: DeviceSettings = {
  uiScale: "default",
  textSize: null,
  lineHeight: null,
  paragraphGap: null,
  conversationWidth: "default",
  streamReveal: "smooth",
  revealLook: "focus",
  vibration: "organic",
  acceptedNotice: true,
  showMatureContent: false,
  autoLoadCardImages: false,
  finishedSetup: false,
  lastBackupAt: null,
  notifyReplies: false,
  checkUpdates: false,
  closeToTray: true,
  readingControls: "message",
  waveLook: "ribbons",
  talkSounds: true,
  soundsKept: "ask",
};

/** Settings that point to a model, and so to a connection. */
export const MODEL_SETTINGS = [
  "mainModel",
  "helperModel",
  "decisionModel",
  "titleModel",
  "tidyModel",
  "pictureWriterModel",
  "picturePainter",
  "speechModel",
  "scriptModel",
  "dictationModel",
  "wordsModel",
  "memoryModel",
  "talkModel",
  "talkSpeechModel",
  "talkDictationModel",
  "talkPainter",
] as const satisfies readonly (keyof SharedSettings)[];

/** The settings as voice mode uses them. */
export const talkSettings = (settings: Settings): Settings => ({
  ...settings,
  picturePainter: settings.talkPainter
    ? { kind: "builtin", ...settings.talkPainter }
    : settings.picturePainter,
  speechModel: settings.talkSpeechModel ?? settings.speechModel,
  dictationModel: settings.talkDictationModel ?? settings.dictationModel,
});

/** The model for a small job: its own, else the helper, else the main one. */
export const jobModel = (
  settings: Settings,
  job: "titleModel" | "tidyModel" | "pictureWriterModel" | "scriptModel" | "wordsModel",
): ModelRef | null => settings[job] ?? settings.helperModel ?? settings.mainModel;

type Row = { key: string; valueJson: string };

/** Fonts that came with the app up to version 0.5, and what took their place. */
const FONTS_BEFORE: Record<string, ReadingFont> = {
  "plus-jakarta-sans": "nunito-sans",
  lora: "literata",
};

export async function readSettings(store: Store): Promise<Settings> {
  const rows = [
    ...(await store.all<Row>("SELECT key, valueJson FROM settings")),
    ...(await store.all<Row>("SELECT key, valueJson FROM device_settings")),
  ];
  const saved = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.valueJson)]));
  // Up to version 0.4 an addon could paint.
  if (saved.picturePainter?.kind === "addon") saved.picturePainter = null;
  for (const key of ["uiFont", "readingFont"]) {
    saved[key] = FONTS_BEFORE[saved[key]] ?? saved[key];
    if (saved[key] === undefined) delete saved[key];
  }
  const all = { ...SHARED, ...DEVICE };
  return Object.fromEntries(
    Object.entries(all).map(([key, value]) => [key, key in saved ? saved[key] : value]),
  ) as Settings;
}

/**
 * A story's own choices are kept beside how its replies are made, so devices on an older version
 * carry them along untouched.
 */
export function splitGeneration(generationJson: string): { generation: Generation; own: StoryOwn } {
  const { story, ...generation } = JSON.parse(generationJson) as Generation & {
    story?: Record<string, unknown>;
  };
  const own = Object.fromEntries(
    STORY_OWN.flatMap((key) => (story && key in story ? [[key, story[key]]] : [])),
  );
  return { generation, own };
}

/** The settings as they are in one story. */
export async function settingsIn(store: Store, chatId: string | null): Promise<Settings> {
  const settings = await readSettings(store);
  if (!chatId) return settings;
  const row = await store.one<{ generationJson: string }>(
    "SELECT generationJson FROM chats WHERE id = ?",
    [chatId],
  );
  return row ? { ...settings, ...splitGeneration(row.generationJson).own } : settings;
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
