export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { readonly [key: string]: JsonValue };
export type JsonArray = readonly JsonValue[];

/** JSON Schema for a tool's arguments. `pattern` isn't allowed. */
export interface JsonSchemaObject {
  readonly type: "object";
  readonly properties: { readonly [key: string]: JsonObject };
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly description?: string;
}

export type ParticipantKind = "human" | "ai";
export type ParticipantRole = "player" | "npc" | "gm";

export interface ChatParticipant {
  readonly id: string;
  readonly chatId: string;
  readonly kind: ParticipantKind;
  readonly role: ParticipantRole;
  readonly name: string;
  readonly characterId?: string;
  readonly personaId?: string;
  readonly turnOrder: number;
  readonly isMuted: boolean;
}

/** A picture kept by the app, usable in parts, messages and backgrounds. */
export interface Picture {
  hash: string;
  alt?: string;
}

/** Someone in the story. `portrait` is the character's or persona's picture. */
export interface Person extends ChatParticipant {
  readonly portrait: Picture | null;
}

/** One message as addons see it: words only, never the model's thinking. */
export interface ChatMessage {
  readonly id: string;
  readonly chatId: string;
  readonly parentMessageId: string | null;
  readonly senderParticipantId: string | null;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly createdAt: number;
}

export interface CharacterSummary {
  readonly id: string;
  readonly name: string;
  readonly nickname: string;
  readonly description: string;
  readonly personality: string;
  readonly scenario: string;
  readonly tags: readonly string[];
}

export type By =
  | { kind: "user" }
  | { kind: "ai" }
  | { kind: "app" }
  | { kind: "addon"; addonId: string };

export interface Screen {
  size: "phone" | "tablet" | "desktop";
  width: number;
  height: number;
  touch: boolean;
}

export interface Progress {
  text?: string;
  /** 0 to 1. */
  fraction?: number;
  data?: JsonValue;
}

export interface ToolCall {
  id: string;
  addonId: string;
  tool: string;
  args: JsonObject;
  status: "starting" | "running" | "done" | "failed";
  progress?: Progress;
  result?: { text: string; data?: JsonValue; pictures?: Picture[] };
  isHidden: boolean;
}

/** One open copy of a frame. The same frame can be open many times, such as once per message. */
export interface FrameCopy {
  copy: string;
  messageId: string | null;
}
