// Types only, by path: this folder has no package of its own to resolve the SDK from.
import type {
  AddonButton,
  AddonCard,
  AddonCommand,
  AddonPanel,
  AddonTool,
  AskRequest,
  ChatMessage,
  Inn,
  InnEvents,
  JsonValue,
  Lorebook,
  PresetV1,
  PresetValidationResult,
  PromptInjection,
  SettingsField,
  StateHandle,
  StoryContext,
} from "../sdk/src/index.js";

type Settings = { [name: string]: JsonValue };

export interface FakeInnOptions {
  readonly settings?: Settings;
  readonly lorebooks?: readonly Lorebook[];
  readonly validate?: (raw: unknown) => PresetValidationResult;
  readonly ask?: (request: AskRequest) => string | Promise<string>;
}

export interface StoryOptions {
  readonly chatId?: string;
  readonly messages?: readonly string[];
  readonly userText?: string;
  readonly people?: readonly string[];
  readonly state?: JsonValue;
}

const missing = (name: string) => (): never => {
  throw new Error(`${name} is not part of the fake Inn`);
};

export function memoryState(initial?: JsonValue): StateHandle {
  let value = initial;
  return {
    get: <T extends JsonValue = JsonValue>() => value as T | undefined,
    set: (next) => {
      value = next;
    },
    clear: () => {
      value = undefined;
    },
  };
}

export function createStory(options: StoryOptions = {}): StoryContext {
  const chatId = options.chatId ?? "chat-1";
  const messages: ChatMessage[] = (options.messages ?? []).map((text, index) => ({
    id: `m${index + 1}`,
    chatId,
    parentMessageId: index === 0 ? null : `m${index}`,
    senderParticipantId: null,
    role: index % 2 === 0 ? "user" : "assistant",
    text,
    createdAt: index,
  }));
  const participants = (options.people ?? ["Mira"]).map((name, index) => ({
    id: `p${index + 1}`,
    chatId,
    kind: "ai" as const,
    role: "npc" as const,
    name,
    turnOrder: index,
    isMuted: false,
  }));
  return {
    chatId,
    messageId: null,
    participants,
    speaker: null,
    messages,
    userText: options.userText ?? "",
    state: memoryState(options.state),
    signal: new AbortController().signal,
  };
}

export function createFakeInn(options: FakeInnOptions = {}) {
  const tools: AddonTool[] = [];
  const commands: AddonCommand[] = [];
  const buttons: AddonButton[] = [];
  const cards: AddonCard[] = [];
  const panels: AddonPanel[] = [];
  const injectors: ((story: StoryContext) => ReturnType<Injector>)[] = [];
  const settingsFields: SettingsField[] = [];
  const listeners: { name: keyof InnEvents; listener: (data: never) => void }[] = [];
  const toasts: string[] = [];
  const asked: AskRequest[] = [];
  const saved: PresetV1[] = [];
  const forStoryCalls: string[] = [];
  const settings: Settings = { ...options.settings };
  let refreshes = 0;
  type Injector = Parameters<Inn["prompt"]["inject"]>[0];

  const none = () => () => {};
  const inn: Inn = {
    sdkVersion: "0.2.0",
    addonId: "test.addon",
    tools: {
      add: (tool) => {
        tools.push(tool);
        return none();
      },
    },
    hooks: { preTurn: missing("hooks.preTurn"), postTurn: missing("hooks.postTurn") },
    prompt: {
      inject: (handler) => {
        injectors.push((story) => handler(story, { isPreview: false }));
        return none();
      },
    },
    commands: {
      add: (command) => {
        commands.push(command);
        return none();
      },
    },
    ui: {
      button: (button) => {
        buttons.push(button);
        return none();
      },
      card: (card) => {
        cards.push(card);
        return none();
      },
      panel: (panel) => {
        panels.push(panel);
        return none();
      },
      settings: (config) => {
        settingsFields.push(...config.fields);
        return none();
      },
      refresh: () => {
        refreshes += 1;
      },
      toast: (message) => {
        toasts.push(message);
      },
      openPanel: missing("ui.openPanel"),
      saveFile: missing("ui.saveFile"),
    },
    slots: { memory: missing("slots.memory"), catalog: missing("slots.catalog") },
    events: {
      on: (name, listener) => {
        listeners.push({ name, listener });
        return none();
      },
    },
    state: {
      kv: {
        get: missing("kv.get"),
        set: missing("kv.set"),
        delete: missing("kv.delete"),
        keys: missing("kv.keys"),
      },
      local: {
        get: missing("local.get"),
        set: missing("local.set"),
        delete: missing("local.delete"),
        keys: missing("local.keys"),
      },
      onUpgrade: () => {},
    },
    settings: { get: async () => ({ ...settings }) },
    ai: {
      ask: async (request) => {
        asked.push(request);
        if (!options.ask) throw new Error("ai.ask was not expected");
        return options.ask(request);
      },
      reply: missing("ai.reply"),
      countTokens: (text) => Math.ceil(text.length / 4),
    },
    secrets: {
      set: missing("secrets.set"),
      has: missing("secrets.has"),
      delete: missing("secrets.delete"),
      listKeys: missing("secrets.listKeys"),
    },
    net: { fetch: missing("net.fetch") },
    presets: {
      validate: async (raw) =>
        options.validate ? options.validate(raw) : { ok: true, preset: raw as PresetV1 },
      list: missing("presets.list"),
      get: missing("presets.get"),
      save: async (preset) => {
        saved.push(preset);
        return { id: preset.id };
      },
      delete: missing("presets.delete"),
    },
    lorebooks: {
      list: async () => options.lorebooks ?? [],
      forStory: async (chatId) => {
        forStoryCalls.push(chatId);
        return options.lorebooks ?? [];
      },
      save: missing("lorebooks.save"),
      delete: missing("lorebooks.delete"),
    },
    chats: {
      current: missing("chats.current"),
      character: missing("chats.character"),
      addMessage: missing("chats.addMessage"),
    },
    assets: { text: missing("assets.text") },
    panel: { post: missing("panel.post"), onMessage: missing("panel.onMessage") },
  };

  const find = <T extends { name: string }>(list: T[], name: string): T => {
    const found = list.find((item) => item.name === name);
    if (!found) throw new Error(`"${name}" was not registered`);
    return found;
  };

  return {
    inn,
    tools,
    commands,
    buttons,
    cards,
    panels,
    settingsFields,
    toasts,
    asked,
    saved,
    forStoryCalls,
    settings,
    get refreshes() {
      return refreshes;
    },
    tool: (name: string) => find(tools, name),
    command: (name: string) => find(commands, name),
    card: (id: string) => {
      const card = cards.find((item) => item.id === id);
      if (!card) throw new Error(`card "${id}" was not registered`);
      return card;
    },
    panel: (id: string) => {
      const panel = panels.find((item) => item.id === id);
      if (!panel) throw new Error(`panel "${id}" was not registered`);
      return panel;
    },
    async inject(story: StoryContext): Promise<PromptInjection[]> {
      const all = await Promise.all(injectors.map((handler) => handler(story)));
      return all.flat();
    },
    emit<K extends keyof InnEvents>(name: K, data: InnEvents[K]) {
      for (const entry of listeners) {
        if (entry.name === name) (entry.listener as (data: InnEvents[K]) => void)(data);
      }
    },
  };
}
