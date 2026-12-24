export const PRESET_SCHEMA_VERSION = "lazyinn-preset/v1" as const;

/**
 * `isGroupChat`: more than one character is in the story. `hasTools`: the AI can use tools.
 * `matureContent`: the user shows mature content, and nobody in the story reads as under 18.
 * `isVoiceMode`: the reply is spoken in a live conversation, so rules about prose don't fit.
 */
export const PRESET_CONDITION_FLAGS = [
  "isGroupChat",
  "hasTools",
  "matureContent",
  "isVoiceMode",
] as const;
export type PresetConditionFlag = (typeof PRESET_CONDITION_FLAGS)[number];

export const BUILTIN_TEMPLATE_VARS = [
  "char.name",
  "char.nickname",
  "char.description",
  "char.personality",
  "char.scenario",
  "char.exampleDialogue",
  "char.systemPrompt",
  "char.postHistoryInstructions",
  "user.name",
  "user.nickname",
  "user.description",
  "chat.title",
  "chat.participants",
] as const;
export type BuiltinTemplateVar = (typeof BUILTIN_TEMPLATE_VARS)[number];

/**
 * Variables usable in prompt text but not in varNonEmpty conditions.
 * `{{char}}` is the card nickname when set; `{{char.name}}` is always the full name.
 * `{{user}}` is the persona name; use `{{user.nickname}}` for the nickname.
 */
export const PROMPT_ONLY_TEMPLATE_VARS = [
  "char",
  "user",
  "chat.isGroup",
  "chat.messageCount",
  "tools.active",
] as const;

export type VarNonEmptyTarget = BuiltinTemplateVar | `control.${string}`;

export type PresetRole = "system" | "user" | "assistant";
export type PresetControlValue = boolean | string | number | readonly string[];
export type PresetControlValues = { readonly [controlId: string]: PresetControlValue };

/** Markers present in order[] must follow: staticPrefix, beforeHistory, @history, postHistory. */
export type PresetOrderMarker =
  | "@history"
  | "@anchor:staticPrefix"
  | "@anchor:beforeHistory"
  | "@anchor:postHistory";

/** Either a preset control/block ID or a built-in runtime marker. */
export type PresetOrderItem = PresetOrderMarker | (string & {});

export interface PresetHistoryFormatting {
  /**
   * Controls when history messages are prefixed with speaker names:
   * - "groupOnly" (default): prefix when > 1 AI or > 1 human participant exists
   * - "always": always prefix non-system messages with a resolved senderParticipantId
   * - "never": never prefix
   */
  readonly speakerPrefixMode?: "groupOnly" | "always" | "never";
  /** Template using {{name}} placeholder; defaults to "{{name}}: ". */
  readonly speakerPrefixTemplate?: string;
  /** Coalesce consecutive non-history system messages while preserving the staticPrefix boundary. */
  readonly coalesceAdjacentSystem?: boolean;
}

export type PresetCondition =
  | { readonly control: string; readonly eq: boolean | string | number }
  | { readonly control: string; readonly neq: boolean | string | number }
  | { readonly control: string; readonly in: readonly (boolean | string | number)[] }
  | { readonly control: string; readonly contains: string }
  | {
      readonly control: string;
      readonly gt?: number;
      readonly gte?: number;
      readonly lt?: number;
      readonly lte?: number;
    }
  | { readonly varNonEmpty: VarNonEmptyTarget }
  | { readonly flag: PresetConditionFlag }
  | { readonly all: readonly PresetCondition[] }
  | { readonly any: readonly PresetCondition[] }
  | { readonly not: PresetCondition };

export interface PresetSection {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly collapsedByDefault?: boolean;
  readonly showWhen?: PresetCondition;
  readonly controls: readonly PresetControl[];
}

export interface PresetChoiceOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  /** Non-empty prompt contributed when selected (omit for value-only controls). */
  readonly prompt?: string;
}

interface PresetControlBase {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  /** Message role when this control emits a prompt (defaults to "system"). */
  readonly role?: PresetRole;
  /** Optional non-negative depth inside @history; items with depth must not appear in order[]. */
  readonly depth?: number;
  readonly showWhen?: PresetCondition;
}

export interface ToggleControl extends PresetControlBase {
  readonly type: "toggle";
  readonly defaultValue: boolean;
  readonly prompt?: string;
  readonly offPrompt?: string;
}

export interface RadioControl extends PresetControlBase {
  readonly type: "radio";
  readonly options: readonly PresetChoiceOption[];
  readonly defaultValue: string;
}

export interface SelectControl extends PresetControlBase {
  readonly type: "select";
  readonly options: readonly PresetChoiceOption[];
  readonly defaultValue: string;
}

export interface ChecklistControl extends PresetControlBase {
  readonly type: "checklist";
  readonly options: readonly PresetChoiceOption[];
  readonly defaultValue: readonly string[];
  /** Separator between selected option prompts (defaults to "\n\n"). */
  readonly joinWith?: string;
}

export interface SliderControl extends PresetControlBase {
  readonly type: "slider";
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit?: string;
  readonly defaultValue: number;
  readonly prompt?: string;
}

export interface TextControl extends PresetControlBase {
  readonly type: "text";
  readonly multiline?: boolean;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly defaultValue: string;
  readonly prompt?: string;
}

export interface TagsControl extends PresetControlBase {
  readonly type: "tags";
  readonly placeholder?: string;
  readonly maxItems?: number;
  readonly defaultValue: readonly string[];
  readonly prompt?: string;
}

export type PresetControl =
  | ToggleControl
  | RadioControl
  | SelectControl
  | ChecklistControl
  | SliderControl
  | TextControl
  | TagsControl;

export interface PresetPromptBlock {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** Defaults to true. */
  readonly enabled?: boolean;
  /** Defaults to "system". */
  readonly role?: PresetRole;
  /** Optional non-negative depth inside @history; blocks with depth must not appear in order[]. */
  readonly depth?: number;
  readonly showWhen?: PresetCondition;
  readonly prompt: string;
  /** When true (default), omit if rendered prompt is whitespace-only. */
  readonly skipIfEmpty?: boolean;
}

export interface PresetV1 {
  readonly schemaVersion: typeof PRESET_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly author?: string;
  readonly version?: string;
  readonly tags?: readonly string[];
  readonly historyFormatting?: PresetHistoryFormatting;
  readonly sections: readonly PresetSection[];
  readonly blocks: readonly PresetPromptBlock[];
  readonly order: readonly PresetOrderItem[];
}

export interface PresetValidationIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
  readonly code: string;
}

export type PresetValidationResult =
  | { readonly ok: true; readonly preset: PresetV1 }
  | { readonly ok: false; readonly issues: readonly PresetValidationIssue[] };

export interface PresetSummary {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly isBuiltIn: boolean;
}
