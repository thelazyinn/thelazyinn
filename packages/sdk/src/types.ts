export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { readonly [key: string]: JsonValue };
export type JsonArray = readonly JsonValue[];

/** Standard JSON Schema object for LLM tool parameters (maps 1:1 to pi-agent-core / pi-ai). */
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
  readonly avatarUrl?: string;
  readonly turnOrder: number;
  readonly isMuted: boolean;
}

export interface TextPart {
  readonly type: "text";
  readonly text: string;
}

export interface ImagePart {
  readonly type: "image";
  readonly url: string;
  readonly mimeType: string;
  readonly alt?: string;
}

export interface ToolCallPart {
  readonly type: "tool_call";
  readonly toolCallId: string;
  readonly toolName: string;
  readonly args: JsonObject;
  readonly result?: {
    readonly content: readonly (TextPart | ImagePart)[];
    readonly details?: JsonValue;
    readonly isError?: boolean;
  };
  readonly status: "pending" | "running" | "complete" | "error";
}

export type MessagePart = TextPart | ImagePart | ToolCallPart;

export interface ChatMessage {
  readonly id: string;
  readonly chatId: string;
  readonly parentMessageId: string | null;
  readonly senderParticipantId: string | null;
  readonly role: "user" | "assistant" | "system";
  readonly parts: readonly MessagePart[];
  /** Concatenation of text parts. */
  readonly text: string;
  readonly createdAt: number;
}

export interface ChatSnapshot {
  readonly id: string;
  readonly title: string;
  readonly currentLeafId: string | null;
  readonly activePresetId: string | null;
  readonly participants: readonly ChatParticipant[];
  /** Active branch messages ordered root to leaf (oldest first, currentLeafId last). */
  readonly branchMessages: readonly ChatMessage[];
}

export interface CharacterSummary {
  readonly id: string;
  readonly name: string;
  readonly nickname?: string;
  readonly description: string;
  readonly personality: string;
  readonly scenario: string;
  readonly tags: readonly string[];
  readonly hasEmbeddedLorebook: boolean;
  /** Read-only CCv2/CCv3 card data.extensions metadata. */
  readonly extensions?: JsonObject;
}

export interface PersonaSummary {
  readonly id: string;
  readonly name: string;
  readonly nickname?: string;
  readonly description: string;
  readonly avatarUrl?: string;
  readonly isDefault: boolean;
}
