import type {
  AddonAction,
  AddonButton,
  AddonCard,
  AddonCommand,
  AddonDefinition,
  AddonPanel,
  AddonTool,
  CatalogProvider,
  HttpRequest,
  Inn,
  InnSdkErrorCode,
  JsonObject,
  JsonValue,
  MemoryProvider,
  PreTurnResult,
  PromptInjection,
  SettingsField,
  StateHandle,
  StoryContext,
} from "@thelazyinn/sdk";
import type { Port } from "./protocol.js";

/**
 * Runs inside the addon's worker. It keeps the addon's functions there and turns everything into
 * messages. **It is sent to the worker as text**, so it may not use anything from outside itself.
 *
 * Nothing here is a protection: addon code shares this worker. The app checks every message.
 */
export function addonRuntime(
  port: Port,
  load: () => Promise<{ default?: AddonDefinition }>,
  init: { addonId: string; sdkVersion: string },
): void {
  type Data = Record<string, unknown>;
  type WireStory = Omit<StoryContext, "state" | "signal" | "speaker"> & {
    speakerId: string | null;
    state?: JsonValue;
    isStateTooOld?: boolean;
  };

  const tools = new Map<string, AddonTool>();
  const commands = new Map<string, AddonCommand>();
  const buttons = new Map<string, AddonButton>();
  const cards = new Map<string, AddonCard>();
  const panels = new Map<string, AddonPanel>();
  const preTurn = new Set<(story: StoryContext) => unknown>();
  const postTurn = new Set<(story: StoryContext) => unknown>();
  const inject = new Set<(story: StoryContext, info: { isPreview: boolean }) => unknown>();
  const listeners = new Map<string, Set<(data: never) => void>>();
  const panelListeners = new Set<(data: JsonValue) => void>();
  let fields: readonly SettingsField[] = [];
  let memory: MemoryProvider | undefined;
  let catalog: CatalogProvider | undefined;
  let upgrade: ((value: JsonValue, oldVersion: number) => JsonValue) | undefined;

  const send = (message: Data) => port.postMessage(JSON.stringify(message));
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: unknown) => void }>();
  const running = new Map<number, AbortController>();
  let count = 0;

  const fail = (code: InnSdkErrorCode, message: string, details?: unknown) =>
    Object.assign(new Error(message), { name: "InnSdkError", code, details });
  const ask = <T>(method: string, ...args: unknown[]): Promise<T> => {
    count += 1;
    const id = count;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      send({ t: "call", id, m: method, a: args });
    });
  };

  const describe = () => ({
    tools: [...tools.values()].map((t) => ({
      name: t.name,
      parameters: t.parameters,
      hasCheck: Boolean(t.isEnabled),
    })),
    commands: [...commands.values()].map((c) => ({
      name: c.name,
      description: c.description,
      usage: c.usage,
    })),
    buttons: [...buttons.values()].map((b) => ({
      id: b.id,
      place: b.place,
      label: b.label,
      icon: b.icon,
    })),
    cards: [...cards.values()].map((c) => ({ id: c.id, place: c.place })),
    panels: [...panels.values()].map((p) => ({ id: p.id, title: p.title, icon: p.icon })),
    hooks: { preTurn: preTurn.size > 0, postTurn: postTurn.size > 0, inject: inject.size > 0 },
    fields,
    memory: memory ? { learns: Boolean(memory.learn) } : null,
    catalog: catalog ? { name: catalog.name } : null,
  });
  let isRegistered = false;
  let isTelling = false;
  const changed = () => {
    if (!isRegistered || isTelling) return;
    isTelling = true;
    queueMicrotask(() => {
      isTelling = false;
      send({ t: "registered", d: describe() });
    });
  };
  const keep = <T>(map: Map<string, T>, key: string, value: T) => {
    if (map.has(key)) throw fail("CONFLICT", `"${key}" is already there`);
    map.set(key, value);
    changed();
    return () => {
      if (map.get(key) === value) map.delete(key);
      changed();
    };
  };
  const hold = <T>(set: Set<T>, value: T) => {
    set.add(value);
    changed();
    return () => {
      set.delete(value);
      changed();
    };
  };

  const store = (scope: "kv" | "local") => ({
    get: <T>(key: string) => ask<T | undefined>(`${scope}.get`, key),
    set: (key: string, value: JsonValue) => ask<void>(`${scope}.set`, key, value),
    delete: (key: string) => ask<void>(`${scope}.delete`, key),
    keys: () => ask<readonly string[]>(`${scope}.keys`),
  });

  const inn: Inn = {
    sdkVersion: init.sdkVersion as Inn["sdkVersion"],
    addonId: init.addonId,
    tools: { add: (tool) => keep(tools, tool.name, tool) },
    hooks: {
      preTurn: (handler) => hold(preTurn, handler),
      postTurn: (handler) => hold(postTurn, handler),
    },
    prompt: { inject: (handler) => hold(inject, handler) },
    commands: { add: (command) => keep(commands, command.name, command) },
    ui: {
      button: (button) => keep(buttons, button.id, button),
      card: (card) => keep(cards, card.id, card),
      panel: (panel) => keep(panels, panel.id, panel),
      settings: (settings) => {
        fields = settings.fields;
        changed();
        return () => {
          fields = [];
          changed();
        };
      },
      refresh: () => send({ t: "refresh" }),
      toast: (message) => send({ t: "toast", text: String(message) }),
      openPanel: (id) => send({ t: "openPanel", id }),
      saveFile: (file) => ask("ui.saveFile", file),
    },
    slots: {
      memory: (provider) => {
        memory = provider;
        changed();
        return () => {
          memory = undefined;
          changed();
        };
      },
      catalog: (provider) => {
        catalog = provider;
        changed();
        return () => {
          catalog = undefined;
          changed();
        };
      },
    },
    events: {
      on: (name, listener) => {
        const set = listeners.get(name) ?? new Set();
        listeners.set(name, set);
        set.add(listener as (data: never) => void);
        return () => {
          set.delete(listener as (data: never) => void);
        };
      },
    },
    state: {
      kv: store("kv") as Inn["state"]["kv"],
      local: store("local") as Inn["state"]["local"],
      onUpgrade: (handler) => {
        upgrade = handler;
      },
    },
    settings: { get: () => ask("settings.get") },
    ai: {
      ask: (request) => ask("ai.ask", request),
      reply: (request) => ask("ai.reply", request ?? {}),
      countTokens: (text) => {
        let other = 0;
        for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x2e7f) other += 1;
        return Math.ceil((text.length - other) / 3.6 + other * 0.9);
      },
    },
    secrets: {
      set: (name, value, host) => ask("secrets.set", name, value, host),
      has: (name) => ask("secrets.has", name),
      delete: (name) => ask("secrets.delete", name),
      listKeys: () => ask("secrets.list"),
    },
    net: {
      fetch: async (url, request: HttpRequest = {}) => {
        const answer = await ask<{
          status: number;
          headers: Record<string, string>;
          body: string;
        }>("net.fetch", String(url), request);
        const bytes = Uint8Array.from(atob(answer.body), (c) => c.charCodeAt(0));
        const text = () => new TextDecoder().decode(bytes);
        return {
          ok: answer.status >= 200 && answer.status < 300,
          status: answer.status,
          headers: answer.headers,
          text,
          json: () => JSON.parse(text()),
          bytes: () => bytes,
        };
      },
    },
    presets: {
      validate: (raw) => ask("presets.validate", raw),
      list: () => ask("presets.list"),
      get: (id) => ask("presets.get", id),
      save: (preset, options) => ask("presets.save", preset, options ?? {}),
      delete: (id) => ask("presets.delete", id),
    },
    lorebooks: {
      list: () => ask("lorebooks.list"),
      forStory: (chatId) => ask("lorebooks.forStory", chatId),
      save: (book) => ask("lorebooks.save", book),
      delete: (id) => ask("lorebooks.delete", id),
    },
    chats: {
      current: () => ask("chats.current"),
      character: (id) => ask("chats.character", id),
      addMessage: (text) => ask("chats.addMessage", text),
    },
    assets: { text: (path) => ask("assets.text", path) },
    panel: {
      post: (data) => send({ t: "panel", d: data }),
      onMessage: (handler) => {
        panelListeners.add(handler);
        return () => {
          panelListeners.delete(handler);
        };
      },
    },
  };

  /** Gives a handler the story with a private copy of its state, and reports what it changed. */
  const withStory = async (
    wire: WireStory | null,
    signal: AbortSignal,
    work: (story: StoryContext) => unknown,
  ): Promise<Data> => {
    if (!wire) return { r: await work(null as never) };
    let value = wire.state;
    const changes = { any: false };
    const check = () => {
      if (wire.isStateTooOld) {
        throw fail("STATE_TOO_OLD", "This saved state needs a converter: inn.state.onUpgrade");
      }
    };
    const state: StateHandle = {
      get: <T extends JsonValue>() => {
        check();
        return value as T | undefined;
      },
      set: (next) => {
        check();
        value = JSON.parse(JSON.stringify(next));
        changes.any = true;
      },
      clear: () => {
        check();
        value = undefined;
        changes.any = true;
      },
    };
    const r = await work({
      chatId: wire.chatId,
      messageId: wire.messageId,
      participants: wire.participants,
      speaker: wire.participants.find((p) => p.id === wire.speakerId) ?? null,
      messages: wire.messages,
      userText: wire.userText,
      state,
      signal,
    });
    return { r, ...(changes.any && { s: value ?? null }) };
  };
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw fail("NOT_FOUND", `The addon has no ${what}`);
    return value;
  };

  type Handler = (input: Data, signal: AbortSignal) => Promise<Data>;
  const story = (input: Data) => (input.story ?? null) as WireStory | null;
  const handlers: Record<string, Handler> = {
    start: async () => {
      const addon = (await load()).default;
      if (typeof addon?.register !== "function") {
        throw new Error("main.js has no default export from defineAddon()");
      }
      await addon.register(inn);
      isRegistered = true;
      return { r: describe() };
    },
    preTurn: (input, signal) =>
      withStory(story(input), signal, async (s) => {
        const result: { speakerId?: string; cancel?: string } = {};
        for (const handler of preTurn) {
          Object.assign(result, (await handler(s)) as PreTurnResult | undefined);
          if (result.cancel !== undefined) break;
        }
        return result;
      }),
    postTurn: (input, signal) =>
      withStory(story(input), signal, async (s) => {
        for (const handler of postTurn) await handler(s);
      }),
    inject: (input, signal) =>
      withStory(story(input), signal, async (s) => {
        const all: PromptInjection[] = [];
        for (const handler of inject) {
          const given = await handler(s, { isPreview: input.isPreview === true });
          if (Array.isArray(given)) all.push(...given);
        }
        return all;
      }),
    enabledTools: (input, signal) =>
      withStory(story(input), signal, async (s) => {
        const on: string[] = [];
        for (const tool of tools.values()) {
          if (!tool.isEnabled || (await tool.isEnabled(s))) on.push(tool.name);
        }
        return on;
      }),
    tool: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(tools.get(input.name as string), "such tool").execute(input.args as JsonObject, s),
      ),
    command: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(commands.get(input.name as string), "such command").execute(input.args as string, s),
      ),
    button: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(buttons.get(input.id as string), "such button").onAction(s),
      ),
    card: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(cards.get(input.id as string), "such card").render(s),
      ),
    cardAction: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(cards.get(input.id as string), "such card").onAction?.(input.action as AddonAction, s),
      ),
    panel: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(panels.get(input.id as string), "such panel").render(s),
      ),
    panelAction: (input, signal) =>
      withStory(story(input), signal, (s) =>
        need(panels.get(input.id as string), "such panel").onAction?.(
          input.action as AddonAction,
          s,
        ),
      ),
    recall: (input, signal) =>
      withStory(story(input), signal, (s) => need(memory, "memory").recall(s)),
    learn: (input, signal) =>
      withStory(story(input), signal, (s) => need(memory, "memory").learn?.(s)),
    catalog: async (input) => ({
      r: await need(catalog, "catalog").list(input.query as { text: string; page: number }),
    }),
    download: async (input) => ({
      r: await need(catalog, "catalog").download(input.id as string),
    }),
    upgrade: async (input) => ({
      r: need(upgrade, "converter for older state")(
        input.value as JsonValue,
        input.version as number,
      ),
    }),
  };

  port.onmessage = (event) => {
    const message = JSON.parse(event.data as string) as Data & { id: number; t: string };
    if (message.t === "call") {
      const stop = new AbortController();
      running.set(message.id, stop);
      Promise.resolve()
        .then(() =>
          need(handlers[message.m as string], "such call")(message.a as Data, stop.signal),
        )
        .then((result) => send({ t: "reply", id: message.id, ...result }))
        .catch((error) =>
          send({
            t: "reply",
            id: message.id,
            e: { code: error?.code, message: String(error?.message ?? error) },
          }),
        )
        .finally(() => running.delete(message.id));
    } else if (message.t === "stop") {
      running.get(message.id)?.abort();
    } else if (message.t === "reply") {
      const wait = waiting.get(message.id);
      waiting.delete(message.id);
      const error = message.e as { code: InnSdkErrorCode; message: string; details?: unknown };
      if (error) wait?.reject(fail(error.code, error.message, error.details));
      else wait?.resolve(message.r as never);
    } else if (message.t === "event") {
      for (const listener of listeners.get(message.name as string) ?? []) {
        listener(message.d as never);
      }
    } else if (message.t === "panel") {
      for (const listener of panelListeners) listener(message.d as JsonValue);
    }
  };
}
