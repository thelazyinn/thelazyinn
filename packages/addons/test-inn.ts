// Types only, by path: this folder has no package of its own to resolve the SDK from.
import type {
  Action,
  AskRequest,
  By,
  ChatMessage,
  DecideRequest,
  Events,
  Inn,
  JsonValue,
  Lorebook,
  Part,
  PartRule,
  PresetV1,
  PresetValidationResult,
  PromptInjection,
  Setting,
  StateHandle,
  Story,
  Tool,
  View,
  WindowOptions,
} from "../sdk/src/index.js";

type Settings = { [name: string]: JsonValue };
type Command = Parameters<Inn["commands"]["add"]>[0];
type Button = Parameters<Inn["ui"]["button"]>[0];
type Panel = Parameters<Inn["ui"]["panel"]>[0];
type Page = Parameters<Inn["pages"]["add"]>[0];
type DrawingRule = Exclude<PartRule, { how: "hide" }>;
type Decided = { [name: string]: string | null };
type AllowChangesHandler = Parameters<Inn["shared"]["allowChanges"]>[1];

export interface FakeInnOptions {
  readonly settings?: Settings;
  readonly lorebooks?: readonly Lorebook[];
  readonly validate?: (raw: unknown) => PresetValidationResult;
  readonly ask?: (request: AskRequest) => string | Promise<string>;
  readonly decide?: (request: DecideRequest) => Decided | Promise<Decided>;
  /** What `inn.story.run` works on. */
  readonly openStory?: Story;
  readonly openWindow?: (
    id: string,
    data: JsonValue | undefined,
    options?: WindowOptions,
  ) => JsonValue | undefined | Promise<JsonValue | undefined>;
}

export interface FakeStoryOptions {
  readonly chatId?: string;
  readonly messages?: readonly string[];
  readonly people?: readonly string[];
  readonly state?: JsonValue;
  readonly settings?: Settings;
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

export function createStory(options: FakeStoryOptions = {}): Story {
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
    portrait: null,
  }));
  return {
    chatId,
    messageId: null,
    participants,
    speaker: null,
    messages,
    state: memoryState(options.state),
    settings: options.settings ?? {},
    signal: new AbortController().signal,
  };
}

export function createFakeInn(options: FakeInnOptions = {}) {
  const tools: Tool[] = [];
  const commands: Command[] = [];
  const buttons: Button[] = [];
  const parts: { part: Part; rule: PartRule }[] = [];
  const panels: Panel[] = [];
  const glances: Parameters<Inn["ui"]["glance"]>[0][] = [];
  const pages: Page[] = [];
  const sharedValues = new Map<string, JsonValue>();
  const storySharedValues = new Map<string, Map<string, JsonValue>>();
  const sharedAllowHandlers = new Map<string, AllowChangesHandler>();
  const openedWindows: { id: string; data?: JsonValue; options?: WindowOptions }[] = [];
  let upgradeHandler: ((value: JsonValue, oldVersion: number) => JsonValue) | null = null;
  const injectors: ((story: Story) => ReturnType<Injector>)[] = [];
  const settingsFields: Setting[] = [];
  const listeners: { name: keyof Events; listener: (data: never) => void }[] = [];
  const toasts: string[] = [];
  const asked: AskRequest[] = [];
  const decided: DecideRequest[] = [];
  const afterReply: ((story: Story) => unknown)[] = [];
  const framePosts: { frame: string; data: JsonValue }[] = [];
  const frameHandlers: { frame: string; handler: (data: JsonValue) => void }[] = [];
  const saved: PresetV1[] = [];
  const forStoryCalls: string[] = [];
  const settings: Settings = { ...options.settings };
  let refreshes = 0;
  type Injector = Parameters<Inn["prompt"]["inject"]>[0];

  const none = () => () => {};
  const inn: Inn = {
    sdkVersion: "0.4.0",
    addonId: "test.addon",
    on: (name, listener) => {
      listeners.push({ name, listener: listener as (data: never) => void });
      return none();
    },
    chat: {
      current: missing("chat.current"),
      send: missing("chat.send"),
      reply: missing("chat.reply"),
      regenerate: missing("chat.regenerate"),
      continue: missing("chat.continue"),
      stop: missing("chat.stop"),
      undo: missing("chat.undo"),
      writeAsMe: missing("chat.writeAsMe"),
      skipAddons: missing("chat.skipAddons"),
      page: missing("chat.page"),
      message: missing("chat.message"),
      versions: missing("chat.versions"),
      add: missing("chat.add"),
      edit: missing("chat.edit"),
      delete: missing("chat.delete"),
      chooseVersion: missing("chat.chooseVersion"),
      restore: missing("chat.restore"),
      composer: {
        get: missing("chat.composer.get"),
        set: missing("chat.composer.set"),
        insert: missing("chat.composer.insert"),
        focus: missing("chat.composer.focus"),
      },
      cast: {
        add: missing("chat.cast.add"),
        remove: missing("chat.cast.remove"),
        replace: missing("chat.cast.replace"),
        reorder: missing("chat.cast.reorder"),
        update: missing("chat.cast.update"),
        setPersona: missing("chat.cast.setPersona"),
      },
      options: {
        get: missing("chat.options.get"),
        set: missing("chat.options.set"),
        models: missing("chat.options.models"),
      },
      notes: {
        list: missing("chat.notes.list"),
        save: missing("chat.notes.save"),
        delete: missing("chat.notes.delete"),
      },
      memory: {
        measure: missing("chat.memory.measure"),
        setStart: missing("chat.memory.setStart"),
      },
      lastPrompt: missing("chat.lastPrompt"),
      scrollTo: missing("chat.scrollTo"),
      openDrawer: missing("chat.openDrawer"),
    },
    story: {
      run: async (work) => {
        if (!options.openStory) throw new Error("story.run was not expected");
        return work(options.openStory);
      },
    },
    change: {
      message: missing("change.message"),
      speaker: missing("change.speaker"),
      liveText: missing("change.liveText"),
      reply: missing("change.reply"),
      afterReply: (handler) => {
        afterReply.push(handler);
        return none();
      },
    },
    draw: {
      part: (part, rule) => {
        parts.push({ part, rule });
        return none();
      },
      look: missing("draw.look"),
      marks: missing("draw.marks"),
      takeover: missing("draw.takeover"),
      refresh: () => {
        refreshes += 1;
      },
    },
    ui: {
      panel: (panel) => {
        panels.push(panel);
        return none();
      },
      glance: (glance) => {
        glances.push(glance);
        return none();
      },
      open: async (id, data, winOptions) => {
        openedWindows.push({
          id,
          ...(data !== undefined && { data }),
          ...(winOptions && { options: winOptions }),
        });
        return options.openWindow ? options.openWindow(id, data, winOptions) : undefined;
      },
      close: () => {},
      button: (button) => {
        buttons.push(button);
        return none();
      },
      onMessageAction: missing("ui.onMessageAction"),
      toast: (message) => {
        toasts.push(message);
      },
      saveFile: missing("ui.saveFile"),
    },
    frames: {
      post: (frame, data) => {
        framePosts.push({ frame, data });
      },
      onMessage: (frame, handler) => {
        frameHandlers.push({
          frame,
          handler: (data) => handler(data, { copy: "copy-1", messageId: null }),
        });
        return none();
      },
    },
    tools: {
      add: (tool) => {
        tools.push(tool);
        return none();
      },
    },
    commands: {
      add: (command) => {
        commands.push(command);
        return none();
      },
    },
    prompt: {
      inject: (handler) => {
        injectors.push((story) => handler(story, { isPreview: false }));
        return none();
      },
    },
    preset: {
      current: missing("preset.current"),
      extend: missing("preset.extend"),
    },
    pages: {
      add: (page) => {
        pages.push(page);
        return none();
      },
    },
    settings: {
      define: (fields) => {
        settingsFields.push(...fields);
        return none();
      },
      get: async () => ({ ...settings }),
    },
    shared: {
      set: (name, value, story) => {
        if (!story) {
          sharedValues.set(name, value);
          return;
        }
        let byChat = storySharedValues.get(story.chatId);
        if (!byChat) {
          byChat = new Map();
          storySharedValues.set(story.chatId, byChat);
        }
        byChat.set(name, value);
      },
      get: async (_addonId, name, story) =>
        story ? storySharedValues.get(story.chatId)?.get(name) : sharedValues.get(name),
      allowChanges: (name, handler) => {
        sharedAllowHandlers.set(name, handler);
        return () => {
          if (sharedAllowHandlers.get(name) === handler) sharedAllowHandlers.delete(name);
        };
      },
      change: missing("shared.change"),
      offer: missing("shared.offer"),
      call: missing("shared.call"),
    },
    pictures: {
      add: missing("pictures.add"),
      bytes: missing("pictures.bytes"),
    },
    slots: {
      catalog: missing("slots.catalog"),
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
      onUpgrade: (handler) => {
        upgradeHandler = handler;
      },
    },
    ai: {
      ask: async (request) => {
        asked.push(request);
        if (!options.ask) throw new Error("ai.ask was not expected");
        return options.ask(request);
      },
      decide: async (request) => {
        decided.push(request);
        if (!options.decide) throw new Error("ai.decide was not expected");
        return options.decide(request);
      },
      picture: missing("ai.picture"),
      readAloud: missing("ai.readAloud"),
      countTokens: (text) => Math.ceil(text.length / 4),
    },
    secrets: {
      set: missing("secrets.set"),
      has: missing("secrets.has"),
      delete: missing("secrets.delete"),
      listKeys: missing("secrets.listKeys"),
    },
    net: { fetch: missing("net.fetch") },
    assets: { text: missing("assets.text") },
    library: {
      character: missing("library.character"),
      characters: missing("library.characters"),
      personas: missing("library.personas"),
      presets: {
        validate: async (raw) =>
          options.validate ? options.validate(raw) : { ok: true, preset: raw as PresetV1 },
        list: missing("library.presets.list"),
        get: missing("library.presets.get"),
        save: async (preset) => {
          saved.push(preset);
          return { id: preset.id };
        },
        delete: missing("library.presets.delete"),
      },
      lorebooks: {
        list: async () => options.lorebooks ?? [],
        forStory: async (chatId) => {
          forStoryCalls.push(chatId);
          return options.lorebooks ?? [];
        },
        save: missing("library.lorebooks.save"),
        delete: missing("library.lorebooks.delete"),
      },
    },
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
    parts,
    panels,
    pages,
    openedWindows,
    settingsFields,
    toasts,
    asked,
    decided,
    framePosts,
    saved,
    forStoryCalls,
    settings,
    get refreshes() {
      return refreshes;
    },
    tool: (name: string) => find(tools, name),
    async finishReply(story: Story): Promise<void> {
      for (const handler of afterReply) await handler(story);
    },
    fromFrame(frame: string, data: JsonValue): void {
      for (const one of frameHandlers) if (one.frame === frame) one.handler(data);
    },
    command: (name: string) => find(commands, name),
    part: (name: Part): DrawingRule => {
      const found = parts.find((item) => item.part === name && item.rule.how !== "hide");
      if (!found || found.rule.how === "hide") throw new Error(`part "${name}" was not registered`);
      return found.rule;
    },
    glance: (id: string) => {
      const glance = glances.find((item) => item.id === id);
      if (!glance) throw new Error(`glance "${id}" was not registered`);
      return glance;
    },
    panel: (id: string) => {
      const panel = panels.find((item) => item.id === id);
      if (!panel) throw new Error(`panel "${id}" was not registered`);
      return panel;
    },
    page: (id: string) => {
      const page = pages.find((item) => item.id === id);
      if (!page) throw new Error(`page "${id}" was not registered`);
      return page;
    },
    upgrade: (value: JsonValue, oldVersion: number) => {
      if (!upgradeHandler) throw new Error("state.onUpgrade was not registered");
      return upgradeHandler(value, oldVersion);
    },
    sharedFor: (name: string, story?: Story) =>
      story ? storySharedValues.get(story.chatId)?.get(name) : sharedValues.get(name),
    async simulateSharedChange(
      name: string,
      wanted: JsonValue,
      story: Story | null,
      fromAddonId = "other.addon",
    ): Promise<JsonValue | undefined> {
      const handler = sharedAllowHandlers.get(name);
      if (!handler) throw new Error(`shared.allowChanges("${name}") was not registered`);
      const kept = await handler(wanted, { addonId: fromAddonId }, story);
      if (kept !== undefined) {
        if (story) {
          let byChat = storySharedValues.get(story.chatId);
          if (!byChat) {
            byChat = new Map();
            storySharedValues.set(story.chatId, byChat);
          }
          byChat.set(name, kept);
        } else {
          sharedValues.set(name, kept);
        }
      }
      return kept;
    },
    async inject(story: Story): Promise<PromptInjection[]> {
      const all = await Promise.all(injectors.map((handler) => handler(story)));
      return all.flat();
    },
    emit<K extends keyof Events>(name: K, data: Events[K], by: By = { kind: "app" }) {
      for (const entry of listeners) {
        if (entry.name === name) {
          (entry.listener as (data: Events[K] & { by: By }) => void)({ ...data, by });
        }
      }
    },
    action: (action: Action): Action => action,
    view: (view: View): View => view,
  };
}
