import type { SDK_API_VERSION } from "./manifest.js";
import type { PresetSummary, PresetV1, PresetValidationResult } from "./preset.js";
import type {
  CharacterSummary,
  ChatMessage,
  ChatParticipant,
  ChatSnapshot,
  JsonObject,
  JsonSchemaObject,
  JsonValue,
} from "./types.js";
import type { ButtonPlace, CardPlace, SettingsField, View } from "./view.js";

export type Disposable = () => void;
type MaybePromise<T> = T | Promise<T>;

export type PromptAnchor =
  | { readonly zone: "staticPrefix" }
  | { readonly zone: "beforeHistory" }
  | { readonly zone: "inHistory"; readonly depth: number }
  | { readonly zone: "postHistory" };

export interface PromptInjection {
  /** Stable within the addon. */
  readonly id: string;
  readonly anchor: PromptAnchor;
  readonly role?: "system" | "user" | "assistant";
  /** `{{char}}` and `{{user}}` are filled in. */
  readonly content: string;
  /** Higher comes first within an anchor, and is kept longest when space runs out. */
  readonly priority?: number;
  /** The most this text may use. Larger texts are left out whole. */
  readonly maxTokens?: number;
}

/**
 * The addon's value at this point of the story. Changes are saved with the reply, and undo,
 * swipes and branches bring older values back.
 */
export interface StateHandle {
  get<T extends JsonValue = JsonValue>(): T | undefined;
  set(value: JsonValue): void;
  clear(): void;
}

/** Where in which story something happens. */
export interface StoryContext {
  readonly chatId: string;
  /** The message a card, button or finished reply belongs to. */
  readonly messageId: string | null;
  readonly participants: readonly ChatParticipant[];
  readonly speaker: ChatParticipant | null;
  /** The open branch, oldest first. Empty without `chat:read`. */
  readonly messages: readonly ChatMessage[];
  /** What the user just wrote. Empty without `chat:read`. */
  readonly userText: string;
  readonly state: StateHandle;
  readonly signal: AbortSignal;
}

export interface PreTurnResult {
  readonly speakerId?: string;
  /** Stops the turn before anything is sent, and shows this reason. */
  readonly cancel?: string;
}

export interface ToolResult {
  /** What the AI reads. */
  readonly text: string;
  /** What the user sees instead of the text. */
  readonly view?: View;
  readonly isError?: boolean;
}

export interface AddonTool {
  /** One of the names in the manifest's `tools`, with the same label and description. */
  readonly name: string;
  readonly parameters: JsonSchemaObject;
  readonly isEnabled?: (story: StoryContext) => MaybePromise<boolean>;
  execute(args: JsonObject, story: StoryContext): MaybePromise<ToolResult>;
}

export interface CommandResult {
  readonly text?: string;
  readonly view?: View;
}
export interface AddonCommand {
  /** Without the slash. Matches `^[a-z0-9][a-z0-9_-]{0,31}$`. */
  readonly name: string;
  readonly description: string;
  readonly usage?: string;
  execute(args: string, story: StoryContext): MaybePromise<CommandResult | undefined>;
}

export interface AddonAction {
  readonly action: string;
  readonly value?: JsonValue;
  /** What the inputs in the same view hold, by name. */
  readonly inputs: JsonObject;
}

export interface AddonButton {
  readonly id: string;
  readonly place: ButtonPlace;
  readonly label: string;
  readonly icon?: string;
  onAction(story: StoryContext): MaybePromise<void>;
}
export interface AddonCard {
  readonly id: string;
  readonly place: CardPlace;
  render(story: StoryContext): MaybePromise<View | null>;
  onAction?(action: AddonAction, story: StoryContext): MaybePromise<void>;
}
export interface AddonPanel {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  /** `null` when no story is open. */
  render(story: StoryContext | null): MaybePromise<View>;
  onAction?(action: AddonAction, story: StoryContext | null): MaybePromise<void>;
}

/** Takes the place of the built-in way of remembering a long story. */
export interface MemoryProvider {
  recall(story: StoryContext): MaybePromise<readonly PromptInjection[]>;
  learn?(story: StoryContext): MaybePromise<void>;
}
export interface CatalogItem {
  readonly id: string;
  readonly kind: "character" | "preset" | "theme" | "lorebook";
  readonly name: string;
  readonly author?: string;
  readonly summary?: string;
  /** A small picture as base64, at most 200 KB. */
  readonly thumbnail?: { readonly mimeType: string; readonly data: string };
}
/** Adds a source to Discover. */
export interface CatalogProvider {
  readonly name: string;
  list(query: {
    readonly text: string;
    readonly page: number;
  }): MaybePromise<{ readonly items: readonly CatalogItem[]; readonly hasMore: boolean }>;
  /** The whole file, as base64. */
  download(id: string): MaybePromise<{ readonly name: string; readonly data: string }>;
}

export interface KeyValueStore {
  get<T extends JsonValue = JsonValue>(key: string): Promise<T | undefined>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<readonly string[]>;
}

export interface AskRequest {
  /** `helper` needs `ai:helper`, `main` needs `ai:main`. */
  readonly model?: "helper" | "main";
  readonly system?: string;
  readonly prompt: string;
  readonly maxTokens?: number;
}

export interface HttpRequest {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  readonly headers?: { readonly [name: string]: string };
  /** Header name to secret name. The app adds the value; the addon never sees it. */
  readonly secretHeaders?: { readonly [name: string]: string };
  readonly body?: string;
}
export interface HttpResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { readonly [name: string]: string };
  text(): string;
  json<T = JsonValue>(): T;
  bytes(): Uint8Array;
}

export interface LorebookEntry {
  readonly name: string;
  readonly content: string;
  readonly keys: readonly string[];
  readonly isEnabled: boolean;
  /** `secondaryKeys`, `selective`, `caseSensitive`, `constant`, `position`, `useRegex`. */
  readonly rules: JsonObject;
  readonly priority: number;
  /** Fields from the original file that the app doesn't use. Give them back when saving. */
  readonly extras?: JsonObject;
}
export interface Lorebook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly isGlobal: boolean;
  readonly isEnabled: boolean;
  /** How many of the latest messages are searched for keys. */
  readonly scanDepth: number | null;
  readonly tokenBudget: number | null;
  readonly recursiveScanning: boolean;
  readonly entries: readonly LorebookEntry[];
  readonly chatIds: readonly string[];
  readonly characterIds: readonly string[];
}
export type LorebookInput = Omit<Lorebook, "id" | "chatIds" | "characterIds"> & {
  readonly id?: string;
};

export interface InnEvents {
  /** The user opened a story, or left one. */
  "story:opened": { readonly chatId: string | null };
  /** Messages, branch or people changed in the open story. */
  "story:changed": { readonly chatId: string };
  "lorebooks:changed": Record<string, never>;
  "settings:changed": Record<string, never>;
}

export type InnSdkErrorCode =
  | "PERMISSION_DENIED"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "AI_UNAVAILABLE"
  | "ABORTED"
  | "BUSY"
  | "LIMIT"
  | "TIMEOUT"
  | "HOST_NOT_ALLOWED"
  | "STATE_TOO_OLD"
  | "INTERNAL_ERROR";

/** What a failed call to the app throws. Check `code`, not `instanceof`. */
export class InnSdkError extends Error {
  constructor(
    readonly code: InnSdkErrorCode,
    message: string,
    readonly details?: JsonValue,
  ) {
    super(message);
    this.name = "InnSdkError";
  }
}

/** Everything an addon can do. Functions stay in the addon; only data crosses to the app. */
export interface Inn {
  readonly sdkVersion: typeof SDK_API_VERSION;
  readonly addonId: string;

  readonly tools: { add(tool: AddonTool): Disposable };
  readonly hooks: {
    /** Runs before a reply. Needs `prompt`. At most 30 seconds. */
    preTurn(
      handler:
        | ((story: StoryContext) => MaybePromise<PreTurnResult | undefined>)
        | ((story: StoryContext) => MaybePromise<void>),
    ): Disposable;
    /** Runs after a reply is saved. Needs `chat:read`. At most 2 minutes. */
    postTurn(handler: (story: StoryContext) => MaybePromise<void>): Disposable;
  };
  readonly prompt: {
    /** Adds text to what the AI is told. Needs `prompt`. At most 2 seconds, and no `ai` or `net`. */
    inject(
      handler: (
        story: StoryContext,
        info: { readonly isPreview: boolean },
      ) => MaybePromise<readonly PromptInjection[]>,
    ): Disposable;
  };
  readonly commands: { add(command: AddonCommand): Disposable };
  readonly ui: {
    button(button: AddonButton): Disposable;
    card(card: AddonCard): Disposable;
    panel(panel: AddonPanel): Disposable;
    settings(settings: { readonly fields: readonly SettingsField[] }): Disposable;
    /** Asks the app to draw this addon's cards and panels again. */
    refresh(): void;
    toast(message: string): void;
    openPanel(id: string): void;
    /** Offers the user a file to keep. */
    saveFile(file: { readonly name: string; readonly text: string }): Promise<void>;
  };
  readonly slots: {
    memory(provider: MemoryProvider): Disposable;
    catalog(provider: CatalogProvider): Disposable;
  };
  readonly events: {
    on<K extends keyof InnEvents>(name: K, listener: (data: InnEvents[K]) => void): Disposable;
  };

  readonly state: {
    /** In backups. */
    readonly kv: KeyValueStore;
    /** Only on this device. */
    readonly local: KeyValueStore;
    /** Turns a value saved by an older `stateVersion` into today's shape. */
    onUpgrade(handler: (value: JsonValue, oldVersion: number) => JsonValue): void;
  };
  /** The values of the fields from `ui.settings`. Secrets are left out. */
  readonly settings: { get(): Promise<{ readonly [name: string]: JsonValue }> };
  readonly ai: {
    ask(request: AskRequest): Promise<string>;
    /** Makes a character reply. Only right after the user presses a button or runs a command. */
    reply(request?: { readonly speakerId?: string }): Promise<void>;
    countTokens(text: string): number;
  };
  readonly secrets: {
    /** Kept for one approved host, and never readable again. Users normally type secrets in settings. */
    set(name: string, value: string, host: string): Promise<void>;
    has(name: string): Promise<boolean>;
    delete(name: string): Promise<void>;
    listKeys(): Promise<readonly string[]>;
  };
  readonly net: { fetch(url: string, request?: HttpRequest): Promise<HttpResponse> };
  readonly presets: {
    validate(raw: unknown): Promise<PresetValidationResult>;
    list(): Promise<readonly PresetSummary[]>;
    get(id: string): Promise<PresetV1>;
    /** Without `presets:write`, the app asks the user to keep one new preset. */
    save(preset: PresetV1, options?: { readonly id?: string }): Promise<{ readonly id: string }>;
    delete(id: string): Promise<void>;
  };
  readonly lorebooks: {
    list(): Promise<readonly Lorebook[]>;
    /** Every book that counts in this story: global, linked to it, or to someone in it. */
    forStory(chatId: string): Promise<readonly Lorebook[]>;
    save(book: LorebookInput): Promise<{ readonly id: string }>;
    delete(id: string): Promise<void>;
  };
  readonly chats: {
    /** The open story, or null. Needs `chat:read`. */
    current(): Promise<ChatSnapshot | null>;
    character(id: string): Promise<CharacterSummary>;
    /** Adds a message under the addon's name. Needs `chat:write`. */
    addMessage(text: string): Promise<void>;
  };
  readonly assets: { text(path: string): Promise<string> };
  /** Messages to and from the addon's own drawn panel. */
  readonly panel: {
    post(data: JsonValue): void;
    onMessage(handler: (data: JsonValue) => void): Disposable;
  };
}

export interface AddonDefinition {
  /** Runs once when the addon starts. Must finish within 10 seconds. */
  register(inn: Inn): MaybePromise<void>;
}

/** The default export of an addon's `main.js`. */
export function defineAddon(definition: AddonDefinition): AddonDefinition {
  return definition;
}
