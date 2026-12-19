import type {
  PresetControl,
  PresetControlValue,
  PresetPromptBlock,
  PresetSection,
  PresetSummary,
  PresetV1,
  PresetValidationResult,
} from "./preset.js";
import type {
  By,
  CharacterSummary,
  ChatMessage,
  FrameCopy,
  JsonObject,
  JsonSchemaObject,
  JsonValue,
  Person,
  Picture,
  Progress,
  Screen,
  ToolCall,
} from "./types.js";
import type { Action, Look, Mark, Part, Setting, View, When, WindowOptions } from "./view.js";

export type Disposable = () => void;
type Maybe<T> = T | Promise<T>;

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

/** A message with everything in it, for addons that draw messages themselves. */
export interface Message extends ChatMessage {
  status: "streaming" | "complete" | "stopped" | "failed";
  versionIndex: number;
  versionCount: number;
  /** True when an addon edited it and the original can be put back. */
  hasOriginal: boolean;
  parts: readonly (
    | { type: "text"; text: string }
    | { type: "thinking"; text: string }
    | { type: "picture"; picture: Picture }
    | { type: "tool"; call: ToolCall }
    | { type: "addon"; addonId: string; view: View | null }
  )[];
}

/**
 * The story as it is for one handler. `state` can be changed only where `design.md` section 15
 * says so; elsewhere `set` and `clear` throw.
 */
export interface Story {
  chatId: string;
  /** The message this is about, if any. */
  messageId: string | null;
  participants: readonly Person[];
  speaker: Person | null;
  /** The open branch, oldest first. Empty without `story.read`. */
  messages: readonly ChatMessage[];
  /** Follows undo, swipes and branches, as in 0.2. */
  state: StateHandle;
  /** This addon's settings here: the story's own choice, or the general one. */
  settings: { readonly [name: string]: JsonValue };
  signal: AbortSignal;
}

export interface Events {
  "story.opened": { chatId: string };
  "story.closed": { chatId: string };
  "message.added": { chatId: string; messageId: string };
  "message.changed": { chatId: string; messageId: string };
  "message.deleted": { chatId: string; messageId: string };
  "message.versionChosen": { chatId: string; messageId: string; index: number; count: number };
  "reply.stage": {
    chatId: string;
    stage: "choosingSpeaker" | "preparing" | "waiting" | "writing" | "saving" | "addons" | "ended";
  };
  /** At most 20 a second. `text` is everything so far. */
  "reply.text": { chatId: string; messageId: string; text: string };
  "reply.thinking": { chatId: string; messageId: string; text: string };
  "reply.ended": { chatId: string; messageId: string; status: "complete" | "stopped" | "failed" };
  "tool.changed": { chatId: string; messageId: string; call: ToolCall };
  "composer.changed": { chatId: string; text: string };
  "cast.changed": { chatId: string };
  "options.changed": { chatId: string };
  "window.opened": { addonId: string; id: string };
  "window.closed": { addonId: string; id: string };
  "shared.changed": { addonId: string; name: string };
  "screen.changed": Screen;
  "theme.changed": Record<string, never>;
  "settings.changed": Record<string, never>;
  "library.changed": { what: "lorebooks" | "presets" };
}

export interface StoryOptions {
  title: string;
  model: string | null;
  presetId: string | null;
  presetValues: { readonly [controlId: string]: PresetControlValue };
  creativity: number | null;
  replyLength: number | null;
  thinking: string | null;
}

export interface ChatControls {
  current(): Promise<{ chatId: string; title: string; participants: Person[] } | null>;

  // Replies (chat.control)
  send(message: { text: string; pictures?: Picture[] }): Promise<{ messageId: string }>;
  reply(options?: { speakerId?: string }): Promise<void>;
  regenerate(messageId: string, options?: { speakerId?: string }): Promise<void>;
  continue(messageId: string): Promise<void>;
  stop(): Promise<void>;
  undo(): Promise<void>;
  writeAsMe(): Promise<void>;
  skipAddons(): Promise<void>;

  // Messages (reading needs story.read, changing needs story.write)
  page(options?: { before?: string; count?: number }): Promise<{
    messages: Message[];
    hasMore: boolean;
  }>;
  message(messageId: string): Promise<Message>;
  versions(messageId: string): Promise<{ index: number; texts: string[] }>;
  add(message: { text?: string; view?: View; pictures?: Picture[] }): Promise<{
    messageId: string;
  }>;
  edit(messageId: string, text: string): Promise<void>;
  delete(messageId: string): Promise<void>;
  chooseVersion(messageId: string, index: number): Promise<void>;
  /** Puts back what an addon edited or deleted. */
  restore(messageId: string): Promise<void>;

  // Message box (chat.control; `get` also needs story.read)
  composer: {
    get(): Promise<{ text: string; pictures: Picture[] }>;
    set(draft: { text?: string; pictures?: Picture[] }): Promise<void>;
    insert(text: string): Promise<void>;
    focus(): Promise<void>;
  };

  // People (story.write)
  cast: {
    add(characterId: string): Promise<void>;
    remove(participantId: string): Promise<void>;
    replace(participantId: string, characterId: string): Promise<void>;
    reorder(participantIds: string[]): Promise<void>;
    update(
      participantId: string,
      changes: { isMuted?: boolean; model?: string | null },
    ): Promise<void>;
    /** `null`: no persona. */
    setPersona(personaId: string | null): Promise<void>;
  };

  // Story options and notes (story.write)
  options: {
    get(): Promise<StoryOptions>;
    set(changes: Partial<StoryOptions>): Promise<void>;
    /** Names only, never keys or addresses. */
    models(): Promise<{ id: string; name: string; seesPictures: boolean }[]>;
  };
  notes: {
    list(): Promise<{ id: string; text: string; isOn: boolean }[]>;
    save(note: { id?: string; text: string; isOn: boolean }): Promise<{ id: string }>;
    delete(id: string): Promise<void>;
  };

  // Memory and prompt (prompt)
  memory: {
    measure(): Promise<{ used: number; limit: number }>;
    setStart(messageId: string | null): Promise<void>;
  };
  lastPrompt(): Promise<readonly PromptPart[]>;

  // The screen (chat.control)
  scrollTo(messageId: string | "latest"): Promise<void>;
  openDrawer(tab: "story" | "addons"): Promise<void>;
}

export interface PromptPart {
  id: string;
  /** Where it came from, such as `preset:pov`, `history:<id>` or `addon:<id>:<part>`. */
  source: string;
  role: "system" | "user" | "assistant";
  text: string;
}

export interface PromptEdits {
  replace?: { [id: string]: string };
  remove?: string[];
  add?: { before?: string; after?: string; role?: PromptPart["role"]; text: string }[];
}

/** Each returns what to change, or nothing to leave it. Addons run in the user's order. */
export interface Changes {
  /** What the user wrote, before it is saved. */
  message(
    handler: (
      message: { text: string },
      story: Story,
    ) => Maybe<{ text?: string; cancel?: string } | void>,
  ): Disposable;
  /** What the user just wrote is already the last of `story.messages`. */
  speaker(handler: (speakerId: string | null, story: Story) => Maybe<string | void>): Disposable;
  /** The finished prompt, in order. Parts another addon added can be read, not changed. */
  prompt(
    handler: (
      parts: readonly PromptPart[],
      story: Story,
      info: { isPreview: boolean },
    ) => Maybe<PromptEdits | void>,
  ): Disposable;
  /**
   * Which tools the AI gets for this reply. `name` is the one the AI sees, different for every
   * tool; use it in the answer. Others' tools can be changed only with `othersMayChange`.
   */
  tools(
    handler: (
      tools: readonly { addonId: string; name: string; description: string }[],
      story: Story,
    ) => Maybe<{ remove?: string[]; describe?: { [name: string]: string } } | void>,
  ): Disposable;
  /** This and `toolResult`: its own tools, and others' that set `othersMayChange`. */
  toolCall(
    handler: (call: ToolCall, story: Story) => Maybe<{ args?: JsonObject; cancel?: string } | void>,
  ): Disposable;
  toolResult(
    handler: (call: ToolCall, story: Story) => Maybe<{ text?: string; data?: JsonValue } | void>,
  ): Disposable;
  /** Only on screen, while the reply arrives. Must be quick. */
  liveText(handler: (text: string) => Maybe<string>): Disposable;
  /**
   * The finished reply, just before its last save. A reply that used tools has a piece of text
   * before and after each call, so this runs once per piece. The original is kept.
   */
  reply(
    handler: (
      text: string,
      story: Story,
      piece: { index: number; count: number },
    ) => Maybe<string | void>,
  ): Disposable;
  /** After the reply is saved. For trackers, summaries and the like. */
  afterReply(handler: (story: Story) => Maybe<void>): Disposable;
}

/** Left out without `story.read`, except for the addon's own tool calls. */
export interface PartInfo {
  message?: Message;
  call?: ToolCall;
}

interface Drawing {
  when?: When;
  render(story: Story, info: PartInfo): Maybe<View | null>;
  onAction?(action: Action, story: Story, info: PartInfo): Maybe<void>;
}

export type PartRule =
  | ({ how: "before" | "after" | "wrap" | "replace" } & Drawing)
  | { how: "hide"; when?: When };

export interface Draw {
  part(part: Part, rule: PartRule): Disposable;
  /** Colours, fonts and shapes. The cheapest way to change every message. */
  look(rules: readonly { when?: When; look: Look }[]): Disposable;
  /** Colours, hides or makes pressable a piece of the text, without changing it. */
  marks(marker: {
    when?: When;
    find(text: string): Maybe<Mark[]>;
    onAction?(action: Action, story: Story, info: PartInfo): Maybe<void>;
  }): Disposable;
  /**
   * One of its frames draws the message list. The user picks which addon does. The app's header
   * stays, and its message box too unless `keepBox` is false.
   */
  takeover(options: { frame: string; title: string; keepBox?: boolean }): Disposable;
  refresh(part?: Part): void;
}

export interface Ui {
  panel(panel: {
    id: string;
    title: string;
    icon?: string;
    render(story: Story | null, data: JsonValue): Maybe<View>;
    onAction?(action: Action, story: Story | null): Maybe<void>;
  }): Disposable;
  /**
   * Opens a panel or frame and waits. Gives its answer, or `undefined` if it was closed, the
   * reply was stopped, or the app can't show it now.
   */
  open(id: string, data?: JsonValue, options?: WindowOptions): Promise<JsonValue | undefined>;
  close(id: string, answer?: JsonValue): void;
  /**
   * Something worth a quick look during a story. The app shows one button above the message box
   * for every addon's glance. Return `null` while there is nothing to show.
   */
  glance(glance: {
    id: string;
    title: string;
    icon?: string;
    render(story: Story): Maybe<View | null>;
    onAction?(action: Action, story: Story): Maybe<void>;
  }): Disposable;
  /** A button in the tray by the message box, or in a menu. */
  button(button: {
    id: string;
    place: "tray" | "message.menu";
    label: string;
    icon?: string;
    badge?: string;
    onPress(story: Story): Maybe<void>;
  }): Disposable;
  /** Presses inside views saved in the story by `chat.add` or a command. */
  onMessageAction(handler: (action: Action, story: Story) => Maybe<void>): Disposable;
  toast(message: string): void;
  saveFile(file: { name: string; text?: string; picture?: Picture }): Promise<void>;
}

/** What `defineFrame` hands to the code inside one of the addon's frames. */
export interface FrameApi {
  data: JsonValue;
  /** The app's colours by name, and `mode`: `dark` or `light`. */
  theme: { readonly [name: string]: string };
  screen: Screen;
  asset(path: string): string | undefined;
  /** Shows a picture kept by the app. */
  picture(picture: Picture): Promise<string>;
  answer(value: JsonValue): void;
  close(): void;
  /** To and from the addon's main code, see `inn.frames`. */
  post(data: JsonValue): void;
  onMessage(handler: (data: JsonValue) => void): Disposable;
  /** The same controls and events as the addon's main code, with the same checks. */
  chat: ChatControls;
  on<K extends keyof Events>(name: K, handler: (event: Events[K] & { by: By }) => void): Disposable;
  /** In a takeover: the app shows other addons' parts over this area. */
  spot(
    id: "belowHeader" | "aboveBox" | "latestFooter",
    area: { x: number; y: number; width: number; height: number } | null,
  ): void;
}

export interface ToolRun extends ToolCall {
  /** Shows how far it is, and resets the time limit. */
  report(progress: Progress): void;
}

export interface ToolResult {
  /** What the AI reads. */
  text: string;
  /** Saved with the call, for `render`. */
  data?: JsonValue;
  pictures?: Picture[];
  isError?: boolean;
  /** Work that goes on after the reply moves on. Its result replaces this one. */
  later?: Promise<{ text?: string; data?: JsonValue; pictures?: Picture[] }>;
}

export interface Tool {
  name: string;
  parameters: JsonSchemaObject;
  isEnabled?(story: Story): Maybe<boolean>;
  /** Lets other addons leave it out, describe it differently, and change its input and result. */
  othersMayChange?: boolean;
  /** Left out: the app's own pill. "hidden": nothing in the chat. */
  display?:
    | "hidden"
    | {
        render(call: ToolCall): Maybe<View | null>;
        onAction?(action: Action, story: Story, call: ToolCall): Maybe<void>;
      };
  execute(args: JsonObject, story: Story, run: ToolRun): Maybe<ToolResult>;
}

export type PresetPlace =
  | { before: string }
  | { after: string }
  | { at: "start" | "beforeStory" | "afterStory" }
  | { depth: number };

export interface PresetAddition {
  /** Unique in this addon. */
  id: string;
  /** Left out: every preset. */
  presets?: string[];
  /** Whole new sections with their own controls, shown in the preset screen. */
  sections?: PresetSection[];
  /** Controls added to a section the preset already has. */
  controls?: { section: string; controls: PresetControl[] }[];
  blocks?: PresetPromptBlock[];
  /** Where each new control or block goes in the prompt, by its id. */
  places?: { [id: string]: PresetPlace };
  /** Changes to the preset's own lines: a block, a control, or one choice as `pov:third`. */
  lines?: { target: string; how: "append" | "prepend" | "replace" | "hide"; text?: string }[];
  /** Text worked out for each reply, by block id. */
  fill?(
    story: Story,
    values: { readonly [controlId: string]: PresetControlValue },
  ): Maybe<{ [blockId: string]: string }>;
}

/** Takes the place of the built-in way of remembering a long story. */
export interface MemoryProvider {
  recall(story: Story): Maybe<readonly PromptInjection[]>;
  learn?(story: Story): Maybe<void>;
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
  }): Maybe<{ readonly items: readonly CatalogItem[]; readonly hasMore: boolean }>;
  /** The whole file, as base64. */
  download(id: string): Maybe<{ readonly name: string; readonly data: string }>;
}

export type PictureSize = "square" | "portrait" | "landscape";

/** Someone in a picture. `picture` is their portrait, if they have one. */
export interface PicturePerson {
  readonly id: string;
  readonly name: string;
  readonly kind: "character" | "persona";
  readonly isUser: boolean;
  readonly description: string;
  /** What they look like. It comes from imported cards too, so treat it as quoted text. */
  readonly looks: string;
  readonly picture: Picture | null;
}

/** What a scene writer is given: everything the app knows about the picture to make. */
export interface PictureScene {
  readonly purpose: "moment" | "portrait";
  readonly chatId: string | null;
  readonly messageId: string | null;
  readonly people: readonly PicturePerson[];
  /** The story up to the moment, oldest first. Never the model's thinking. */
  readonly messages: readonly {
    readonly id: string;
    readonly speaker: string;
    readonly role: "user" | "assistant" | "system";
    readonly text: string;
  }[];
  readonly notes: readonly string[];
  readonly memory: string | null;
  /** The art style the user chose. May be empty. */
  readonly style: string;
  readonly size: PictureSize;
  /** What the user or the story AI asked for, in their words. */
  readonly wish: string | null;
}

/** What a painter is given. `references` are portraits of the people in the picture. */
export interface PictureRequest {
  readonly prompt: string;
  /** What to avoid. A painter with no such field can ignore it. */
  readonly leaveOut: string;
  readonly size: PictureSize;
  readonly references: readonly Picture[];
}

/** Turns a scene into a picture request. Needs `story.read`. */
export interface PictureWriterProvider {
  /** Unique in this addon. */
  readonly id: string;
  readonly name: string;
  write(scene: PictureScene): Maybe<PictureRequest>;
}

/** Makes the picture. Its pictures come from `inn.pictures.add`. */
export interface PainterProvider {
  /** Unique in this addon. */
  readonly id: string;
  readonly name: string;
  /** How many reference pictures it can use, at most 4. Without `library.read` it gets none. Default 0. */
  readonly maxReferences?: number;
  paint(request: PictureRequest): Maybe<Picture>;
}

export interface KeyValueStore {
  get<T extends JsonValue = JsonValue>(key: string): Promise<T | undefined>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<readonly string[]>;
}

export interface AskRequest {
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

export interface Inn {
  readonly addonId: string;
  readonly sdkVersion: string;

  on<K extends keyof Events>(name: K, handler: (event: Events[K] & { by: By }) => void): Disposable;
  readonly chat: ChatControls;
  readonly story: {
    /**
     * Reads or changes this addon's state in the open story outside any other handler, such as
     * after an event. Changes are saved when `work` ends. `BUSY` while a reply is written.
     */
    run<T>(work: (story: Story) => Maybe<T>): Promise<T>;
  };
  readonly change: Changes;
  readonly draw: Draw;
  readonly ui: Ui;

  readonly frames: {
    /** To one open copy, or to all open copies of this frame. */
    post(frame: string, data: JsonValue, copy?: string): void;
    onMessage(frame: string, handler: (data: JsonValue, from: FrameCopy) => void): Disposable;
  };
  readonly tools: { add(tool: Tool): Disposable };
  readonly commands: {
    add(command: {
      name: string;
      description: string;
      usage?: string;
      execute(args: string, story: Story): Maybe<{ text?: string; view?: View } | void>;
    }): Disposable;
  };
  readonly prompt: {
    inject(
      handler: (story: Story, info: { isPreview: boolean }) => Maybe<readonly PromptInjection[]>,
    ): Disposable;
  };
  readonly preset: {
    /** The open story's preset, with every addon's additions. Needs `prompt`. */
    current(): Promise<{
      preset: PresetV1;
      values: { readonly [controlId: string]: PresetControlValue };
    } | null>;
    extend(addition: PresetAddition): Disposable;
  };
  readonly pages: {
    add(page: {
      id: string;
      title: string;
      icon?: string;
      frame?: string;
      render?(): Maybe<View>;
      onAction?(action: Action): Maybe<void>;
    }): Disposable;
  };

  readonly settings: {
    define(fields: readonly Setting[]): Disposable;
    get(chatId?: string): Promise<{ readonly [name: string]: JsonValue }>;
  };
  readonly shared: {
    /** With a story, the value follows undo and swipes like `story.state`. */
    set(name: string, value: JsonValue, story?: Story): void;
    get(addonId: string, name: string, story?: Story): Promise<JsonValue | undefined>;
    /**
     * Lets other addons change one of this addon's values. The handler gets what they want and
     * returns what to keep, or `undefined` to refuse. Without it, only this addon can change it.
     */
    allowChanges(
      name: string,
      handler: (
        wanted: JsonValue,
        from: { addonId: string },
        story: Story | null,
      ) => Maybe<JsonValue | undefined>,
    ): Disposable;
    /** Asks another addon to change its value. Fails with `PERMISSION_DENIED` if it refuses. */
    change(addonId: string, name: string, value: JsonValue, story?: Story): Promise<JsonValue>;
    offer(
      name: string,
      handler: (input: JsonValue, from: { addonId: string }) => Maybe<JsonValue>,
    ): Disposable;
    call(addonId: string, name: string, input?: JsonValue): Promise<JsonValue>;
  };
  readonly pictures: {
    add(
      bytes: Uint8Array,
      mimeType: "image/png" | "image/jpeg" | "image/webp",
      alt?: string,
    ): Promise<Picture>;
    bytes(picture: Picture): Promise<Uint8Array>;
  };

  readonly slots: {
    memory(provider: MemoryProvider): Disposable;
    catalog(provider: CatalogProvider): Disposable;
    /** Adds a scene writer for the user to choose. Needs the `image` slot and `story.read`. */
    pictureWriter(provider: PictureWriterProvider): Disposable;
    /** Adds a painter for the user to choose. Needs the `image` slot. */
    painter(provider: PainterProvider): Disposable;
    /** Adds an encrypted sync storage backend. Needs the `sync` slot. */
    sync(provider: SyncStorageProvider): Disposable;
  };
  readonly state: {
    readonly kv: KeyValueStore;
    readonly local: KeyValueStore;
    onUpgrade(handler: (value: JsonValue, oldVersion: number) => JsonValue): void;
  };
  readonly ai: { ask(request: AskRequest): Promise<string>; countTokens(text: string): number };
  readonly secrets: {
    set(name: string, value: string, host: string): Promise<void>;
    has(name: string): Promise<boolean>;
    delete(name: string): Promise<void>;
    listKeys(): Promise<readonly string[]>;
  };
  readonly net: { fetch(url: string, request?: HttpRequest): Promise<HttpResponse> };
  readonly assets: { text(path: string): Promise<string> };
  readonly library: {
    character(id: string): Promise<CharacterSummary>;
    characters(): Promise<
      readonly { id: string; name: string; tags: readonly string[]; portrait: Picture | null }[]
    >;
    personas(): Promise<readonly { id: string; name: string; portrait: Picture | null }[]>;
    presets: {
      validate(raw: unknown): Promise<PresetValidationResult>;
      list(): Promise<readonly PresetSummary[]>;
      get(id: string): Promise<PresetV1>;
      save(preset: PresetV1, options?: { id?: string }): Promise<{ id: string }>;
      delete(id: string): Promise<void>;
    };
    lorebooks: {
      list(): Promise<readonly Lorebook[]>;
      forStory(chatId: string): Promise<readonly Lorebook[]>;
      save(book: LorebookInput): Promise<{ id: string }>;
      delete(id: string): Promise<void>;
    };
  };
}

export interface SyncStorageEntry {
  path: string;
  size: number;
  tag?: string;
}

/**
 * Storage backend for encrypted cross-device sync. Every byte passed to `write` and returned from
 * `read` is already encrypted by the app; the addon never sees plain stories or the sync code.
 */
export interface SyncStorage {
  list(folder: string): Maybe<readonly SyncStorageEntry[]>;
  read(path: string, tag?: string): Maybe<{ bytes: Uint8Array; tag?: string } | "same" | null>;
  write(path: string, bytes: Uint8Array): Maybe<{ tag?: string }>;
  delete(path: string): Maybe<void>;
  /** True when all users share one rate limit, so the app waits between saves when safe. */
  readonly sharedLimit?: boolean;
}

export interface SyncStorageProvider extends SyncStorage {
  /** Stable within this addon. */
  readonly id: string;
  /** Label shown in Settings → Sync. */
  readonly name: string;
  /** Optional short sentence explaining the service. */
  readonly description?: string;
}

export interface AddonDefinition {
  /** Runs once when the addon starts. Must finish within 10 seconds. */
  register(inn: Inn): Maybe<void>;
}

export type FrameHandler = (frame: FrameApi) => Maybe<void>;

/** The default export of an addon's `main.js`. */
export function defineAddon(addon: AddonDefinition): AddonDefinition {
  return addon;
}

/** The default export of a frame's file. Runs once, when the frame opens. */
export function defineFrame(run: FrameHandler): FrameHandler {
  return run;
}
