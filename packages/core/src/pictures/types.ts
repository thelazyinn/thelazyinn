export type PictureSize = "square" | "portrait" | "landscape";

/**
 * What a picture model understands: plain instructions together with pictures, plain sentences
 * only, or the tags of one of three families.
 */
export type ModelKind = "instructions" | "sentences" | "illustrious" | "pony" | "animagine";

/** What is happening in a picture, whichever model paints it. The next picture starts from it. */
export type SceneSheet = {
  place: string;
  light: string;
  framing: string;
  people: { name: string; wears: string; doing: string }[];
};

export type ScenePerson = {
  /** The participant id, or "persona:<id>" / "character:<id>" for a portrait. */
  id: string;
  kind: "character" | "persona";
  name: string;
  isUser: boolean;
  description: string;
  looks: string;
  /** A file hash. */
  picture: string | null;
};

export type Scene = {
  purpose: "moment" | "portrait" | "backdrop";
  chatId: string | null;
  messageId: string | null;
  people: ScenePerson[];
  /** The open branch up to the moment, oldest first, words only. */
  messages: {
    id: string;
    speaker: string;
    role: "user" | "assistant" | "system";
    text: string;
  }[];
  notes: string[];
  memory: string | null;
  style: string;
  size: PictureSize;
  /** What the user or an addon asked for, in their words. */
  wish: string | null;
  /** The sheet of the nearest earlier picture on this branch. */
  earlier: { sheet: SceneSheet; messagesAgo: number } | null;
  /** What the chosen model understands, and how many portraits it takes. */
  painter: { kind: ModelKind; references: number };
};

export type PictureRequest = {
  prompt: string;
  /** What to avoid. Painters that have no such field ignore it. */
  leaveOut: string;
  size: PictureSize;
  /** File hashes, at most 4, most important first. */
  references: string[];
  /** Who the references show, and what to say about them when theirs isn't sent. */
  cast?: { name: string; references: string[]; features: string }[];
  sheet?: SceneSheet;
  /** It stands behind the story, so it isn't shown with its message. */
  isBackdrop?: boolean;
};

/** What a person says about a model that its service can't tell the app about. */
export type PaintOptions = {
  kind: ModelKind;
  sizes?: Record<PictureSize, readonly [number, number]>;
  /** A ComfyUI workflow, as saved with "Export (API)". */
  workflow?: string;
};

export type PainterChoice = {
  kind: "builtin";
  connectionId: string;
  modelId: string;
  modelKind?: ModelKind;
  leaveOut?: string;
  sizes?: PaintOptions["sizes"];
  workflow?: string;
};

export type PictureUsage = { inputTokens?: number; outputTokens?: number; costUsd?: number };

export interface SceneWriter {
  id: string;
  name: string;
  write(scene: Scene, signal: AbortSignal): Promise<PictureRequest>;
}

export type StoredPicture = {
  id: string;
  hash: string;
  chatId: string | null;
  messageId: string | null;
  characterId: string | null;
  personaId: string | null;
  kind: "moment" | "portrait";
  madeBy: "user" | "ai";
  request: PictureRequest;
  writerId: string;
  painterId: string;
  modelId: string | null;
  width: number | null;
  height: number | null;
  createdAt: number;
};
