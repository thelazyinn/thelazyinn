import type {
  ChatMessage,
  ChatParticipant,
  ImagePart,
  JsonObject,
  JsonSchemaObject,
  JsonValue,
  TextPart,
} from "./types.js";

export type PromptAnchor =
  | { readonly zone: "staticPrefix" }
  | { readonly zone: "beforeHistory" }
  | { readonly zone: "inHistory"; readonly depth: number }
  | { readonly zone: "postHistory" };

export interface PromptInjection {
  /** Stable identifier within the addon. */
  readonly id: string;
  readonly anchor: PromptAnchor;
  /** Defaults to "system". */
  readonly role?: "system" | "user" | "assistant";
  /** Core expands {{char}} and {{user}}; other template variables are sent as written. */
  readonly content: string;
  /** Higher priority sorts earlier within the same anchor; defaults to 0. */
  readonly priority?: number;
  /** Soft token budget hint for Core's turn pipeline. */
  readonly maxTokens?: number;
}

export interface TurnNodeStateHandle<T extends JsonValue = JsonValue> {
  /** Read current staged value (or parent branch's latest committed value, or undefined). */
  get(): T | undefined;
  /** Stage the full next snapshot for this addon on the turn being generated. */
  set(next: T): void;
  /** Read-modify-write helper over staged or committed state. */
  update(updater: (prev: T | undefined) => T): void;
  /** Stage removal of this addon's state for the turn being generated. */
  clear(): void;
}

export interface PreTurnContext {
  readonly chatId: string;
  readonly parentMessageId: string | null;
  readonly participants: readonly ChatParticipant[];
  readonly activeSpeaker: ChatParticipant;
  /** Active branch messages ordered root to leaf. */
  readonly branchMessages: readonly ChatMessage[];
  /** Triggering user message text, or null on regenerate/swipe/AI-to-AI turns. */
  readonly latestUserText: string | null;
  readonly signal: AbortSignal;
  readonly nodeState: TurnNodeStateHandle;
}

export interface PreTurnResult {
  /** Optional group-chat speaker override (cascades to subsequent preTurn hooks). */
  readonly overrideSpeakerParticipantId?: string;
  /** Cancel the turn cleanly before calling the LLM and discard all staged nodeState. */
  readonly cancel?: { readonly reason: string };
}

export interface PromptInjectorContext {
  readonly chatId: string;
  readonly parentMessageId: string | null;
  readonly participants: readonly ChatParticipant[];
  readonly activeSpeaker: ChatParticipant;
  /** Active branch messages ordered root to leaf. */
  readonly branchMessages: readonly ChatMessage[];
  readonly latestUserText: string | null;
  /** Current staged nodeState during a turn, or latest committed nodeState during preview. */
  readonly nodeState: JsonValue | undefined;
  /** True when called by Core's live Prompt Inspector preview rather than an active turn. */
  readonly isPreview: boolean;
}

export interface PostTurnContext {
  readonly chatId: string;
  readonly message: ChatMessage;
  readonly participants: readonly ChatParticipant[];
  readonly activeSpeaker: ChatParticipant;
  /** Active branch messages ordered root to leaf, including the committed message. */
  readonly branchMessages: readonly ChatMessage[];
  readonly nodeState: JsonValue | undefined;
  readonly signal: AbortSignal;
}

export interface ToolExecutionContext {
  readonly toolCallId: string;
  readonly chatId: string;
  readonly parentMessageId: string | null;
  readonly activeSpeaker: ChatParticipant;
  readonly participants: readonly ChatParticipant[];
  readonly signal: AbortSignal;
  readonly nodeState: TurnNodeStateHandle;
  /** Stream a full-replacement partial result update to the tool's UI pill while running. */
  readonly onUpdate: (partial: ToolResult) => void;
}

export interface ToolResult {
  readonly content: readonly (TextPart | ImagePart)[];
  readonly details?: JsonValue;
  /** Report tool failure cleanly without throwing (rolls back this tool call's nodeState writes). */
  readonly isError?: boolean;
  /** Hint to end the tool loop after this batch when every call in the batch agrees. */
  readonly terminate?: boolean;
}

export interface AddonToolDefinition {
  /** Unique short tool name matching ^[a-zA-Z0-9_-]{1,64}$. */
  readonly name: string;
  /** Human-readable label for collapsed tool-call pills. */
  readonly label: string;
  readonly description: string;
  readonly parameters: JsonSchemaObject;
  /** Per-addon tool calls always serialize; "parallel" allows concurrency across distinct addons. */
  readonly executionMode?: "sequential" | "parallel";
  /** Optional predicate to omit this tool when irrelevant, preserving the 0-tool fast path. */
  readonly isEnabled?: (ctx: {
    readonly chatId: string;
    readonly activeSpeaker: ChatParticipant;
    readonly participants: readonly ChatParticipant[];
  }) => boolean | Promise<boolean>;
  execute(args: JsonObject, ctx: ToolExecutionContext): Promise<ToolResult>;
}

export interface SlashCommandContext {
  readonly chatId: string;
  readonly args: string;
  readonly activeLeafId: string | null;
  readonly participants: readonly ChatParticipant[];
}

export interface SlashCommandDefinition {
  /** Unique command name without leading slash, matching ^[a-z0-9][a-z0-9_-]{0,31}$. */
  readonly name: string;
  readonly description: string;
  readonly usage?: string;
  execute(ctx: SlashCommandContext): void | Promise<void>;
}
