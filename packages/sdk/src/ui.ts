import type { ComponentType } from "react";
import type { LazyInnAPI } from "./api.js";
import type { UIMountSlot } from "./manifest.js";
import type { ChatMessage, ImagePart, JsonObject, JsonValue, TextPart } from "./types.js";

export interface SlotComponentProps {
  readonly inn: LazyInnAPI;
  readonly chatId: string | null;
  readonly activeLeafId: string | null;
  readonly slot: UIMountSlot;
  /** Populated when slot is "chat.message.actions" or "chat.message.footer". */
  readonly message?: ChatMessage;
}

export interface SlotComponentRegistration {
  /** Unique within this addon. */
  readonly id: string;
  readonly slot: UIMountSlot;
  readonly title?: string;
  /** Format: "emoji:<char>" | "lucide:<name>" | "asset:<relative-path>". */
  readonly icon?: string;
  readonly order?: number;
  readonly component: ComponentType<SlotComponentProps>;
}

export interface ToolRendererProps {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly label: string;
  readonly args: JsonObject;
  readonly status: "pending" | "running" | "complete" | "error";
  readonly result?: {
    readonly content: readonly (TextPart | ImagePart)[];
    readonly details?: JsonValue;
    readonly isError?: boolean;
  };
}

export type ToolRendererComponent = ComponentType<ToolRendererProps>;
