export type PictureSize = "square" | "portrait" | "landscape";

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
  purpose: "moment" | "portrait";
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
  /** What the user or the AI asked for, in their words. */
  wish: string | null;
};

export type PictureRequest = {
  prompt: string;
  /** What to avoid. Painters that have no such field ignore it. */
  leaveOut: string;
  size: PictureSize;
  /** File hashes, at most 4, most important first. */
  references: string[];
};

export type PainterChoice =
  | { kind: "builtin"; connectionId: string; modelId: string }
  | { kind: "addon"; addonId: string; providerId: string; model?: string };

export type PictureUsage = { inputTokens?: number; outputTokens?: number; costUsd?: number };

export interface SceneWriter {
  id: string;
  name: string;
  write(scene: Scene, signal: AbortSignal): Promise<PictureRequest>;
}

export interface Painter {
  id: string;
  name: string;
  /** How many reference pictures it can use. 0 means words only. */
  maxReferences: number;
  paint(
    request: PictureRequest,
    signal: AbortSignal,
  ): Promise<{ bytes: Blob; width?: number; height?: number; usage?: PictureUsage }>;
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

/** Where an addon's provider came from. Its `id` here is `addon:<addonId>:<providerId>`. */
export type ProviderOrigin =
  | { owner: "app" }
  | { owner: "addon"; addonId: string; providerId: string; addonName: string };

export type PictureProviders = {
  writers: ({ id: string; name: string } & ProviderOrigin)[];
  painters: ({ id: string; name: string; maxReferences: number } & ProviderOrigin)[];
};
