import type {
  AddonToolDefinition,
  PostTurnContext,
  PreTurnContext,
  PreTurnResult,
  PromptAnchor,
  PromptInjection,
  PromptInjectorContext,
  SlashCommandDefinition,
} from "./hooks.js";
import type { Disposable, SDK_API_VERSION, SwappableSlotKind } from "./manifest.js";
import type { PresetSummary, PresetV1, PresetValidationResult } from "./preset.js";
import type { SlotProviderMap } from "./slots.js";
import type {
  CharacterSummary,
  ChatMessage,
  ChatSnapshot,
  JsonValue,
  PersonaSummary,
} from "./types.js";
import type { SlotComponentRegistration, ToolRendererComponent } from "./ui.js";

export type ModelRole = "utility" | "primary";

export interface SideAgentRequest {
  /** Defaults to "utility"; requires matching "ai:utility" or "ai:primary" permission. */
  readonly role?: ModelRole;
  /** Allows fallback to Primary when no utility model is configured (requires "ai:primary"). */
  readonly allowPrimaryFallback?: boolean;
  readonly systemPrompt?: string;
  readonly messages: readonly { readonly role: "user" | "assistant"; readonly content: string }[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly responseFormat?: "text" | "json";
  readonly onChunk?: (delta: string) => void;
  readonly signal?: AbortSignal;
}

export interface SideAgentResult {
  readonly text: string;
  readonly modelId: string;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface LazyInnAIAPI {
  runSideAgent(request: SideAgentRequest): Promise<SideAgentResult>;
  isAvailable(role?: ModelRole): Promise<boolean>;
}

export interface KeyValueStore {
  get<T extends JsonValue = JsonValue>(key: string): Promise<T | undefined>;
  set<T extends JsonValue = JsonValue>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<readonly string[]>;
}

export interface LazyInnStateAPI {
  /** Synced per-addon key-value storage. */
  readonly kv: KeyValueStore;
  /** Device-local unsynced storage for heavy caches or embeddings. */
  readonly local: KeyValueStore;
  /** Branch-anchored world state for this addon (rolled back automatically on swipe). */
  readonly node: {
    get<T extends JsonValue = JsonValue>(
      chatId: string,
      messageId?: string | null,
    ): Promise<T | undefined>;
    set<T extends JsonValue = JsonValue>(
      chatId: string,
      value: T,
      messageId?: string | null,
    ): Promise<void>;
    clear(chatId: string, messageId?: string | null): Promise<void>;
    subscribe<T extends JsonValue = JsonValue>(
      chatId: string,
      listener: (state: T | undefined, leafMessageId: string | null) => void,
    ): Disposable;
  };
}

export interface LazyInnPresetsAPI {
  validate(raw: unknown): PresetValidationResult;
  list(): Promise<readonly PresetSummary[]>;
  get(id: string): Promise<PresetV1 | null>;
  save(preset: PresetV1): Promise<{ readonly id: string }>;
  delete(id: string): Promise<void>;
}

export type LorebookSelectiveLogic = "andAny" | "notAll" | "notAny" | "andAll";

export interface LorebookEntry {
  readonly id: string;
  readonly lorebookId: string;
  readonly name: string;
  readonly keys: readonly string[];
  readonly secondaryKeys?: readonly string[];
  readonly selectiveLogic?: LorebookSelectiveLogic;
  readonly content: string;
  readonly enabled: boolean;
  readonly constant?: boolean;
  readonly caseSensitive?: boolean;
  readonly matchWholeWords?: boolean;
  readonly useRegex?: boolean;
  readonly priority: number;
  readonly anchor: PromptAnchor;
  readonly scanDepth?: number;
}

export type LorebookEntryInput = Omit<LorebookEntry, "id" | "lorebookId"> & {
  readonly id?: string;
};

export interface Lorebook {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly scope: "global" | "chat" | "character";
  readonly characterId?: string;
  readonly readOnly?: boolean;
  readonly enabled: boolean;
  readonly scanDepth?: number;
  readonly tokenBudget?: number;
  readonly recursiveScanning?: boolean;
  readonly entries: readonly LorebookEntry[];
}

export interface LorebookInput {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly scope: "global" | "chat";
  readonly enabled: boolean;
  readonly scanDepth?: number;
  readonly tokenBudget?: number;
  readonly recursiveScanning?: boolean;
  readonly entries: readonly LorebookEntryInput[];
}

export interface LazyInnLorebooksAPI {
  listForChat(chatId: string): Promise<readonly Lorebook[]>;
  listAll(): Promise<readonly Lorebook[]>;
  get(id: string): Promise<Lorebook | null>;
  save(lorebook: LorebookInput): Promise<Lorebook>;
  delete(id: string): Promise<void>;
  setChatAttachments(chatId: string, lorebookIds: readonly string[]): Promise<void>;
}

export interface SendMessageOptions {
  readonly role?: "user" | "system";
  readonly senderParticipantId?: string;
  readonly triggerTurn?: boolean;
}

export interface TriggerTurnOptions {
  readonly speakerParticipantId?: string;
}

export interface LazyInnChatsAPI {
  getActiveChatId(): string | null;
  getSnapshot(chatId: string): Promise<ChatSnapshot | null>;
  getCharacter(characterId: string): Promise<CharacterSummary | null>;
  getPersona(personaId: string): Promise<PersonaSummary | null>;
  sendMessage(
    chatId: string,
    text: string,
    options?: SendMessageOptions,
  ): Promise<{ readonly messageId: string }>;
  triggerTurn(chatId: string, options?: TriggerTurnOptions): Promise<void>;
}

/**
 * Addon-scoped encrypted secret storage (AES-256-GCM / WebCrypto vault).
 * Strictly isolated per addonId, never synced, and separate from Core LLM connection keys.
 */
export interface LazyInnSecretsAPI {
  set(key: string, value: string): Promise<void>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  listKeys(): Promise<readonly string[]>;
  get(key: string): Promise<string | undefined>;
}

export interface AddonHttpRequest {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  readonly headers?: { readonly [key: string]: string };
  readonly secretHeaders?: { readonly [headerName: string]: string };
  readonly body?: string | Uint8Array;
  readonly signal?: AbortSignal;
}

export interface AddonHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { readonly [key: string]: string };
  text(): Promise<string>;
  json<T = JsonValue>(): Promise<T>;
  bytes(): Promise<Uint8Array>;
  readonly body: ReadableStream<Uint8Array> | null;
}

export interface LazyInnNetAPI {
  fetch(url: string, init?: AddonHttpRequest): Promise<AddonHttpResponse>;
}

export interface LazyInnAssetsAPI {
  getUrl(relativePath: string): Promise<string>;
}

export interface ThemeInfo {
  readonly paletteId: string;
  readonly mode: "light" | "dark";
}

export interface LazyInnUIAPI {
  toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
  openDrawer(registrationId?: string): void;
  closeDrawer(): void;
  getTheme(): ThemeInfo;
}

export interface InnEventMap {
  "chat:selected": { readonly chatId: string | null };
  "branch:changed": { readonly chatId: string; readonly leafMessageId: string | null };
  "turn:started": { readonly chatId: string; readonly speakerParticipantId: string };
  "turn:delta": {
    readonly chatId: string;
    readonly speakerParticipantId: string;
    readonly textDelta: string;
    readonly fullText: string;
  };
  "turn:completed": { readonly chatId: string; readonly message: ChatMessage };
  "turn:aborted": { readonly chatId: string; readonly reason?: string };
  "theme:changed": ThemeInfo;
  "state:kvChanged": { readonly scope: "kv" | "local"; readonly key: string };
}

export interface LazyInnEventsAPI {
  on<K extends keyof InnEventMap>(
    event: K,
    listener: (payload: InnEventMap[K]) => void,
  ): Disposable;
}

export type InnSdkErrorCode =
  | "PERMISSION_DENIED"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "AI_UNAVAILABLE"
  | "ABORTED"
  | "DISPOSED"
  | "INTERNAL_ERROR";

/** Typed error thrown across the addon/host SDK boundary. */
export class InnSdkError extends Error {
  readonly code: InnSdkErrorCode;
  readonly details?: JsonValue;

  constructor(code: InnSdkErrorCode, message: string, details?: JsonValue) {
    super(message);
    this.name = "InnSdkError";
    this.code = code;
    this.details = details;
  }
}

export interface LazyInnAPI {
  readonly sdkVersion: typeof SDK_API_VERSION;
  readonly addonId: string;

  registerSlotProvider<K extends SwappableSlotKind>(
    kind: K,
    provider: SlotProviderMap[K],
  ): Disposable;

  registerTool(tool: AddonToolDefinition): Disposable;
  registerPreTurnHook(
    hook: (
      ctx: PreTurnContext,
    ) => PreTurnResult | void | Promise<void> | Promise<PreTurnResult | undefined>,
  ): Disposable;
  registerPostTurnHook(hook: (ctx: PostTurnContext) => void | Promise<void>): Disposable;
  registerPromptInjector(
    injector: (
      ctx: PromptInjectorContext,
    ) =>
      | readonly PromptInjection[]
      | void
      | Promise<void>
      | Promise<readonly PromptInjection[] | undefined>,
  ): Disposable;
  registerSlashCommand(command: SlashCommandDefinition): Disposable;

  registerSlotComponent(registration: SlotComponentRegistration): Disposable;
  registerToolRenderer(toolName: string, component: ToolRendererComponent): Disposable;

  readonly ai: LazyInnAIAPI;
  readonly state: LazyInnStateAPI;
  readonly secrets: LazyInnSecretsAPI;
  readonly net: LazyInnNetAPI;
  readonly presets: LazyInnPresetsAPI;
  readonly lorebooks: LazyInnLorebooksAPI;
  readonly chats: LazyInnChatsAPI;
  readonly assets: LazyInnAssetsAPI;
  readonly ui: LazyInnUIAPI;
  readonly events: LazyInnEventsAPI;
}
