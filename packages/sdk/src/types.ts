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

export interface ChatSnapshot {
  readonly id: string;
  readonly title: string;
  readonly participants: readonly ChatParticipant[];
  /** The open branch, oldest first. */
  readonly messages: readonly ChatMessage[];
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
