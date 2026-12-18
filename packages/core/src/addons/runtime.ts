import type {
  Action,
  AddonDefinition,
  CatalogProvider,
  FrameCopy,
  HttpRequest,
  Inn,
  InnSdkErrorCode,
  JsonObject,
  JsonValue,
  Look,
  Mark,
  MemoryProvider,
  PainterProvider,
  Part,
  PartInfo,
  PartRule,
  Picture,
  PictureRequest,
  PictureScene,
  PictureWriterProvider,
  PresetAddition,
  PresetControlValue,
  PromptEdits,
  PromptInjection,
  PromptPart,
  Setting,
  StateHandle,
  Story,
  SyncStorageProvider,
  Tool,
  ToolCall,
  ToolRun,
  When,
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
  type WireStory = Omit<Story, "state" | "signal" | "speaker"> & {
    speakerId: string | null;
    state?: JsonValue;
    isStateTooOld?: boolean;
    writable?: boolean;
  };
  type Command = Parameters<Inn["commands"]["add"]>[0];
  type Button = Parameters<Inn["ui"]["button"]>[0];
  type Panel = Parameters<Inn["ui"]["panel"]>[0];
  type Page = Parameters<Inn["pages"]["add"]>[0];
  type PartEntry = { id: string; part: Part; rule: PartRule };
  type MarkEntry = {
    id: string;
    when?: When;
    find(text: string): Mark[] | Promise<Mark[]>;
    onAction?(action: Action, story: Story, info: PartInfo): void | Promise<void>;
  };

  const tools = new Map<string, Tool>();
  const commands = new Map<string, Command>();
  const buttons = new Map<string, Button>();
  const panels = new Map<string, Panel>();
  const pages = new Map<string, Page>();
  const parts = new Map<string, PartEntry>();
  const glances = new Map<
    string,
    { id: string; title: string; icon: string | undefined; rule: PartRule }
  >();
  const looks = new Set<readonly { when?: When; look: Look }[]>();
  const marks = new Map<string, MarkEntry>();
  let takeover: { frame: string; title: string; keepBox: boolean } | null = null;
  const presetAdditions = new Map<string, PresetAddition>();

  const changeMessage = new Set<Parameters<Inn["change"]["message"]>[0]>();
  const changeSpeaker = new Set<Parameters<Inn["change"]["speaker"]>[0]>();
  const changePrompt = new Set<Parameters<Inn["change"]["prompt"]>[0]>();
  const changeTools = new Set<Parameters<Inn["change"]["tools"]>[0]>();
  const changeToolCall = new Set<Parameters<Inn["change"]["toolCall"]>[0]>();
  const changeToolResult = new Set<Parameters<Inn["change"]["toolResult"]>[0]>();
  const changeLiveText = new Set<Parameters<Inn["change"]["liveText"]>[0]>();
  const changeReply = new Set<Parameters<Inn["change"]["reply"]>[0]>();
  const changeAfterReply = new Set<Parameters<Inn["change"]["afterReply"]>[0]>();
  const inject = new Set<Parameters<Inn["prompt"]["inject"]>[0]>();
  const messageActions = new Set<Parameters<Inn["ui"]["onMessageAction"]>[0]>();

  const listeners = new Map<string, Set<(data: never) => void>>();
  const frameListeners = new Map<string, Set<(data: JsonValue, from: FrameCopy) => void>>();
  const sharedAllow = new Map<
    string,
    (wanted: JsonValue, from: { addonId: string }, story: Story | null) => unknown
  >();
  const sharedOffers = new Map<string, (input: JsonValue, from: { addonId: string }) => unknown>();

  let fields: readonly Setting[] = [];
  const pictureWriters = new Map<string, PictureWriterProvider>();
  const painters = new Map<string, PainterProvider>();
  const syncStorages = new Map<string, SyncStorageProvider>();
  let memory: MemoryProvider | undefined;
  let catalog: CatalogProvider | undefined;
  let upgrade: ((value: JsonValue, oldVersion: number) => JsonValue) | undefined;

  const send = (message: Data) => port.postMessage(JSON.stringify(message));
  const waiting = new Map<
    number,
    { resolve: (v: never) => void; reject: (e: unknown) => void; job?: string }
  >();
  const running = new Map<number, AbortController>();
  const laterControllers = new Map<string, AbortController>();
  const jobStates = new Map<
    string,
    {
      value: JsonValue | undefined;
      changed: boolean;
      sharedChanges: Record<string, JsonValue>;
      refs: number;
    }
  >();
  const storyMeta = new WeakMap<
    Story,
    {
      job?: string;
      writable: boolean;
      lock: () => void;
      sharedChanges: Record<string, JsonValue>;
    }
  >();
  let count = 0;
  let entrySeq = 0;
  let activeJob: string | undefined;
  let listening = 0;

  const fail = (code: InnSdkErrorCode, message: string, details?: unknown) =>
    Object.assign(new Error(message), { name: "InnSdkError", code, details });

  const askWithJob = <T>(
    job: string | undefined,
    method: string,
    ...args: unknown[]
  ): Promise<T> => {
    count += 1;
    const id = count;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve, reject, job });
      const isOutside = !job && (laterControllers.size > 0 || listening > 0);
      send({
        t: "call",
        id,
        ...(job && { job }),
        ...(isOutside && { outside: true }),
        m: method,
        a: args,
      });
    });
  };
  const ask = <T>(method: string, ...args: unknown[]): Promise<T> =>
    askWithJob<T>(activeJob, method, ...args);

  // Pace pictures.add so multiple large images stay under the 50 MB/s port limit.
  const MAX_PIC_BYTES = 18 * 1024 * 1024;
  const RATE_WINDOW = 1_050;
  const RATE_BUDGET = 40 * 1024 * 1024;
  const sentPics: { at: number; size: number }[] = [];
  let picChain: Promise<unknown> = Promise.resolve();
  const toBase64 = (bytes: Uint8Array): string => {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  };
  const fromBase64 = (value: string): Uint8Array => {
    const bin = atob(value);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };
  const waitBudget = async (encodedSize: number) => {
    for (;;) {
      const now = Date.now();
      while (sentPics[0] && now - sentPics[0].at >= RATE_WINDOW) sentPics.shift();
      const used = sentPics.reduce((sum, entry) => sum + entry.size, 0);
      if (used === 0 || used + encodedSize <= RATE_BUDGET) {
        sentPics.push({ at: now, size: encodedSize });
        return;
      }
      const waitMs = Math.max(10, RATE_WINDOW - (now - (sentPics[0]?.at ?? now)));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  };

  const describe = () => ({
    tools: [...tools.values()].map((t) => ({
      name: t.name,
      parameters: t.parameters,
      hasCheck: Boolean(t.isEnabled),
      othersMayChange: Boolean(t.othersMayChange),
      display: t.display === "hidden" ? "hidden" : t.display ? "custom" : "default",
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
      badge: b.badge,
    })),
    parts: [...parts.values()].map((p) => ({
      id: p.id,
      part: p.part,
      how: p.rule.how,
      ...(p.rule.when && { when: p.rule.when }),
    })),
    glances: [...glances.values()].map((g) => ({ id: g.id, title: g.title, icon: g.icon })),
    looks: [...looks].flat(),
    marks: [...marks.values()].map((m) => ({ id: m.id, ...(m.when && { when: m.when }) })),
    takeover,
    panels: [...panels.values()].map((p) => ({ id: p.id, title: p.title, icon: p.icon })),
    pages: [...pages.values()].map((p) => ({
      id: p.id,
      title: p.title,
      icon: p.icon,
      frame: p.frame,
      hasRender: Boolean(p.render),
    })),
    change: {
      message: changeMessage.size > 0,
      speaker: changeSpeaker.size > 0,
      prompt: changePrompt.size > 0,
      tools: changeTools.size > 0,
      toolCall: changeToolCall.size > 0,
      toolResult: changeToolResult.size > 0,
      liveText: changeLiveText.size > 0,
      reply: changeReply.size > 0,
      afterReply: changeAfterReply.size > 0,
    },
    presetAdditions: [...presetAdditions.values()].map((a) => ({
      id: a.id,
      ...(a.presets && { presets: a.presets }),
      ...(a.sections && { sections: a.sections }),
      ...(a.controls && { controls: a.controls }),
      ...(a.blocks && { blocks: a.blocks }),
      ...(a.places && { places: a.places }),
      ...(a.lines && { lines: a.lines }),
      hasFill: Boolean(a.fill),
    })),
    inject: inject.size > 0,
    fields,
    memory: memory ? { learns: Boolean(memory.learn) } : null,
    catalog: catalog ? { name: catalog.name } : null,
    pictureWriters: [...pictureWriters.values()].map(({ id, name }) => ({ id, name })),
    syncStorages: [...syncStorages.values()].map(({ id, name, description, sharedLimit }) => ({
      id,
      name,
      ...(description !== undefined && { description }),
      ...(sharedLimit !== undefined && { sharedLimit }),
    })),
    painters: [...painters.values()].map(({ id, name, maxReferences }) => ({
      id,
      name,
      maxReferences: Number.isInteger(maxReferences) ? (maxReferences as number) : 0,
    })),
    sharedAllow: [...sharedAllow.keys()],
    sharedOffers: [...sharedOffers.keys()],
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
  const findPart = (id: string) =>
    parts.get(id) ?? [...glances.values()].find((glance) => glance.id === id);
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

  const storyRunMap = new Map<string, (story: Story) => unknown>();

  const inn: Inn = {
    sdkVersion: init.sdkVersion,
    addonId: init.addonId,
    on: (name, listener) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener as (data: never) => void);
      return () => {
        set.delete(listener as (data: never) => void);
      };
    },
    chat: {
      current: () => ask("chat.current"),
      send: (message) => ask("chat.send", message),
      reply: (options) => ask("chat.reply", options ?? {}),
      regenerate: (messageId, options) => ask("chat.regenerate", messageId, options ?? {}),
      continue: (messageId) => ask("chat.continue", messageId),
      stop: () => ask("chat.stop"),
      undo: () => ask("chat.undo"),
      writeAsMe: () => ask("chat.writeAsMe"),
      skipAddons: () => ask("chat.skipAddons"),
      page: (options) => ask("chat.page", options ?? {}),
      message: (messageId) => ask("chat.message", messageId),
      versions: (messageId) => ask("chat.versions", messageId),
      add: (message) => ask("chat.add", message),
      edit: (messageId, text) => ask("chat.edit", messageId, text),
      delete: (messageId) => ask("chat.delete", messageId),
      chooseVersion: (messageId, index) => ask("chat.chooseVersion", messageId, index),
      restore: (messageId) => ask("chat.restore", messageId),
      composer: {
        get: () => ask("chat.composer.get"),
        set: (draft) => ask("chat.composer.set", draft),
        insert: (text) => ask("chat.composer.insert", text),
        focus: () => ask("chat.composer.focus"),
      },
      cast: {
        add: (characterId) => ask("chat.cast.add", characterId),
        remove: (participantId) => ask("chat.cast.remove", participantId),
        replace: (participantId, characterId) =>
          ask("chat.cast.replace", participantId, characterId),
        reorder: (participantIds) => ask("chat.cast.reorder", participantIds),
        update: (participantId, changes) => ask("chat.cast.update", participantId, changes),
        setPersona: (personaId) => ask("chat.cast.setPersona", personaId),
      },
      options: {
        get: () => ask("chat.options.get"),
        set: (changes) => ask("chat.options.set", changes),
        models: () => ask("chat.options.models"),
      },
      notes: {
        list: () => ask("chat.notes.list"),
        save: (note) => ask("chat.notes.save", note),
        delete: (id) => ask("chat.notes.delete", id),
      },
      memory: {
        measure: () => ask("chat.memory.measure"),
        setStart: (messageId) => ask("chat.memory.setStart", messageId),
      },
      lastPrompt: () => ask("chat.lastPrompt"),
      scrollTo: (messageId) => ask("chat.scrollTo", messageId),
      openDrawer: (tab) => ask("chat.openDrawer", tab),
    },
    story: {
      run: async <T>(work: (story: Story) => T | Promise<T>): Promise<T> => {
        entrySeq += 1;
        const runId = `run_${entrySeq}`;
        storyRunMap.set(runId, work);
        try {
          return await ask<T>("story.run", runId);
        } finally {
          storyRunMap.delete(runId);
        }
      },
    },
    change: {
      message: (handler) => hold(changeMessage, handler),
      speaker: (handler) => hold(changeSpeaker, handler),
      prompt: (handler) => hold(changePrompt, handler),
      tools: (handler) => hold(changeTools, handler),
      toolCall: (handler) => hold(changeToolCall, handler),
      toolResult: (handler) => hold(changeToolResult, handler),
      liveText: (handler) => hold(changeLiveText, handler),
      reply: (handler) => hold(changeReply, handler),
      afterReply: (handler) => hold(changeAfterReply, handler),
    },
    draw: {
      part: (part, rule) => {
        entrySeq += 1;
        const id = `part_${entrySeq}`;
        return keep(parts, id, { id, part, rule });
      },
      look: (rules) => hold(looks, rules),
      marks: (marker) => {
        entrySeq += 1;
        const id = `mark_${entrySeq}`;
        return keep(marks, id, { id, ...marker });
      },
      takeover: (options) => {
        const entry = {
          frame: options.frame,
          title: options.title,
          keepBox: options.keepBox !== false,
        };
        takeover = entry;
        changed();
        return () => {
          if (takeover === entry) takeover = null;
          changed();
        };
      },
      refresh: (part) => send({ t: "refresh", ...(part && { part }) }),
    },
    ui: {
      panel: (panel) => keep(panels, panel.id, panel),
      glance: ({ id, title, icon, render, onAction }) => {
        entrySeq += 1;
        return keep(glances, id, {
          id: `glance_${entrySeq}`,
          title,
          icon,
          rule: {
            how: "after",
            render: (s) => render(s),
            onAction: (action, s) => onAction?.(action, s),
          },
        });
      },
      open: (id, data = null, options = {}) => ask("ui.open", id, data, options),
      close: (id, answer) =>
        send({ t: "closeWindow", id, ...(answer !== undefined && { answer }) }),
      button: (button) => keep(buttons, button.id, button),
      onMessageAction: (handler) => {
        messageActions.add(handler);
        return () => {
          messageActions.delete(handler);
        };
      },
      toast: (message) => send({ t: "toast", text: String(message) }),
      saveFile: (file) => ask("ui.saveFile", file),
    },
    frames: {
      post: (frame, data, copy) => send({ t: "frame", frame, ...(copy && { copy }), d: data }),
      onMessage: (frame, handler) => {
        const set = frameListeners.get(frame) ?? new Set();
        frameListeners.set(frame, set);
        set.add(handler);
        return () => {
          set.delete(handler);
        };
      },
    },
    tools: { add: (tool) => keep(tools, tool.name, tool) },
    commands: { add: (command) => keep(commands, command.name, command) },
    prompt: { inject: (handler) => hold(inject, handler) },
    preset: {
      current: () => ask("preset.current"),
      extend: (addition) => keep(presetAdditions, addition.id, addition),
    },
    pages: { add: (page) => keep(pages, page.id, page) },
    settings: {
      define: (list) => {
        fields = list;
        changed();
        return () => {
          fields = [];
          changed();
        };
      },
      get: (chatId) => ask("settings.get", ...(chatId !== undefined ? [chatId] : [])),
    },
    shared: {
      set: (name, value, story) => {
        const meta = story ? storyMeta.get(story) : undefined;
        if (story && !meta?.writable) {
          throw fail("PERMISSION_DENIED", "Story state can't be changed here");
        }
        if (story && meta) {
          meta.sharedChanges[name] = JSON.parse(JSON.stringify(value ?? null)) as JsonValue;
        }
        send({
          t: "sharedSet",
          ...(meta?.job && { job: meta.job }),
          name,
          value,
          hasStory: Boolean(story),
        });
      },
      get: (addonId, name, story) => {
        const meta = story ? storyMeta.get(story) : undefined;
        return askWithJob(meta?.job ?? activeJob, "shared.get", addonId, name, Boolean(story));
      },
      allowChanges: (name, handler) => keep(sharedAllow, name, handler),
      change: (addonId, name, value, story) => {
        const meta = story ? storyMeta.get(story) : undefined;
        if (story && !meta?.writable) {
          return Promise.reject(fail("PERMISSION_DENIED", "Story state can't be changed here"));
        }
        return askWithJob(
          meta?.job ?? activeJob,
          "shared.change",
          addonId,
          name,
          value,
          Boolean(story),
        );
      },
      offer: (name, handler) => keep(sharedOffers, name, handler),
      call: (addonId, name, input = null) => ask("shared.call", addonId, name, input),
    },
    pictures: {
      add: (bytes, mimeType, alt) => {
        if (!(bytes instanceof Uint8Array)) {
          return Promise.reject(fail("VALIDATION_ERROR", "Picture bytes must be a Uint8Array"));
        }
        if (bytes.byteLength > MAX_PIC_BYTES) {
          return Promise.reject(fail("LIMIT", "A picture can be at most 18 MB"));
        }
        const job = activeJob;
        const next = picChain.then(async () => {
          const encoded = toBase64(bytes);
          await waitBudget(encoded.length);
          return askWithJob<Picture>(job, "pictures.add", encoded, mimeType, alt);
        });
        picChain = next.catch(() => undefined);
        return next;
      },
      bytes: async (picture) => {
        const encoded = await ask<string>("pictures.bytes", picture);
        return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      },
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
      pictureWriter: (provider) => keep(pictureWriters, provider.id, provider),
      painter: (provider) => keep(painters, provider.id, provider),
      sync: (provider) => keep(syncStorages, provider.id, provider),
    },
    state: {
      kv: store("kv") as Inn["state"]["kv"],
      local: store("local") as Inn["state"]["local"],
      onUpgrade: (handler) => {
        upgrade = handler;
      },
    },
    ai: {
      ask: (request) => ask("ai.ask", request),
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
    assets: { text: (path) => ask("assets.text", path) },
    library: {
      character: (id) => ask("library.character", id),
      characters: () => ask("library.characters"),
      personas: () => ask("library.personas"),
      presets: {
        validate: (raw) => ask("library.presets.validate", raw),
        list: () => ask("library.presets.list"),
        get: (id) => ask("library.presets.get", id),
        save: (preset, options) => ask("library.presets.save", preset, options ?? {}),
        delete: (id) => ask("library.presets.delete", id),
      },
      lorebooks: {
        list: () => ask("library.lorebooks.list"),
        forStory: (chatId) => ask("library.lorebooks.forStory", chatId),
        save: (book) => ask("library.lorebooks.save", book),
        delete: (id) => ask("library.lorebooks.delete", id),
      },
    },
  };

  /** Gives a handler the story with a private copy of its state, and reports what it changed. */
  const withStory = async (
    wire: WireStory | null,
    signal: AbortSignal,
    job: string | undefined,
    work: (story: Story) => unknown,
  ): Promise<Data> => {
    if (!wire) return { r: await work(null as never) };
    let box: {
      value: JsonValue | undefined;
      changed: boolean;
      sharedChanges: Record<string, JsonValue>;
      refs: number;
    };
    const existingBox = job ? jobStates.get(job) : undefined;
    if (existingBox) {
      box = existingBox;
      box.refs += 1;
    } else {
      box = { value: wire.state, changed: false, sharedChanges: {}, refs: 1 };
      if (job) jobStates.set(job, box);
    }
    let writable = wire.writable !== false;
    const check = () => {
      if (wire.isStateTooOld) {
        throw fail("STATE_TOO_OLD", "This saved state needs a converter: inn.state.onUpgrade");
      }
    };
    const state: StateHandle = {
      get: <T extends JsonValue>() => {
        check();
        return box.value as T | undefined;
      },
      set: (next) => {
        if (!writable) throw fail("PERMISSION_DENIED", "Story state can't be changed here");
        check();
        box.value = JSON.parse(JSON.stringify(next));
        box.changed = true;
      },
      clear: () => {
        if (!writable) throw fail("PERMISSION_DENIED", "Story state can't be changed here");
        check();
        box.value = undefined;
        box.changed = true;
      },
    };
    const storyObj: Story = {
      chatId: wire.chatId,
      messageId: wire.messageId,
      participants: wire.participants,
      speaker: wire.participants.find((p) => p.id === wire.speakerId) ?? null,
      messages: wire.messages,
      state,
      settings: wire.settings ?? {},
      signal,
    };
    const meta = {
      job,
      get writable() {
        return writable;
      },
      lock: () => {
        writable = false;
      },
      sharedChanges: box.sharedChanges,
    };
    storyMeta.set(storyObj, meta);
    try {
      const r = await work(storyObj);
      const hasShared = Object.keys(box.sharedChanges).length > 0;
      return {
        r,
        ...(box.changed && { s: box.value ?? null }),
        ...(hasShared && { sh: box.sharedChanges }),
      };
    } finally {
      box.refs -= 1;
      if (job && box.refs <= 0 && jobStates.get(job) === box) jobStates.delete(job);
    }
  };
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw fail("NOT_FOUND", `The addon has no ${what}`);
    return value;
  };

  type Handler = (input: Data, signal: AbortSignal, job: string | undefined) => Promise<Data>;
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
    changeMessage: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        let text = String(input.text ?? "");
        for (const handler of changeMessage) {
          const out = await handler({ text }, s);
          if (out && typeof out.cancel === "string") return { cancel: out.cancel };
          if (out && typeof out.text === "string") text = out.text;
        }
        return { text };
      }),
    changeSpeaker: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        let speakerId = (input.speakerId as string | null) ?? null;
        for (const handler of changeSpeaker) {
          const out = await handler(speakerId, s);
          if (typeof out === "string") speakerId = out;
        }
        return speakerId;
      }),
    changePrompt: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        const edits: PromptEdits[] = [];
        const parts = input.parts as PromptPart[];
        const info = { isPreview: input.isPreview === true };
        for (const handler of changePrompt) {
          const out = await handler(parts, s, info);
          if (out) edits.push(out);
        }
        return edits;
      }),
    changeTools: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        const edits: { remove?: string[]; describe?: Record<string, string> }[] = [];
        const list = input.tools as readonly {
          addonId: string;
          name: string;
          description: string;
        }[];
        for (const handler of changeTools) {
          const out = await handler(list, s);
          if (out) edits.push(out);
        }
        return edits;
      }),
    changeToolCall: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        let call = input.call as ToolCall;
        let args: JsonObject | undefined;
        for (const handler of changeToolCall) {
          const out = await handler(call, s);
          if (out && typeof out.cancel === "string") return { cancel: out.cancel };
          if (out?.args) {
            args = out.args;
            call = { ...call, args };
          }
        }
        return args ? { args } : {};
      }),
    changeToolResult: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        let call = input.call as ToolCall;
        let text: string | undefined;
        let data: JsonValue | undefined;
        for (const handler of changeToolResult) {
          const out = await handler(call, s);
          if (out) {
            if (typeof out.text === "string") text = out.text;
            if ("data" in out && out.data !== undefined) data = out.data;
            call = {
              ...call,
              ...(call.result && {
                result: {
                  ...call.result,
                  ...(text !== undefined && { text }),
                  ...(data !== undefined && { data }),
                },
              }),
            };
          }
        }
        return { ...(text !== undefined && { text }), ...(data !== undefined && { data }) };
      }),
    changeLiveText: async (input) => {
      let text = String(input.text ?? "");
      for (const handler of changeLiveText) {
        const out = await handler(text);
        if (typeof out === "string") text = out;
      }
      return { r: text };
    },
    changeReply: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        let text = String(input.text ?? "");
        const piece = input.piece as { index: number; count: number };
        for (const handler of changeReply) {
          const out = await handler(text, s, piece);
          if (typeof out === "string") text = out;
        }
        return text;
      }),
    afterReply: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        for (const handler of changeAfterReply) await handler(s);
      }),
    inject: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        const all: PromptInjection[] = [];
        for (const handler of inject) {
          const given = await handler(s, { isPreview: input.isPreview === true });
          if (Array.isArray(given)) all.push(...given);
        }
        return all;
      }),
    presetFill: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        const addition = need(presetAdditions.get(input.id as string), "such preset addition");
        if (!addition.fill) return {};
        const out = await addition.fill(
          s,
          (input.values ?? {}) as Record<string, PresetControlValue>,
        );
        return out && typeof out === "object" ? out : {};
      }),
    enabledTools: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        const on: string[] = [];
        for (const tool of tools.values()) {
          if (!tool.isEnabled || (await tool.isEnabled(s))) on.push(tool.name);
        }
        return on;
      }),
    tool: (input, signal, job) => {
      // Outlives the call, so `story.signal` also stops work under `later`.
      const stop = new AbortController();
      signal.addEventListener("abort", () => stop.abort());
      return withStory(story(input), stop.signal, job, async (s) => {
        const call = input.call as ToolCall;
        let laterId: string | undefined;
        const run: ToolRun = {
          ...call,
          report: (progress) => {
            send({
              t: "toolProgress",
              ...(job && !laterId && { job }),
              ...(laterId && { laterId }),
              callId: call.id,
              progress,
            });
          },
        };
        const out = await need(tools.get(input.name as string), "such tool").execute(
          input.args as JsonObject,
          s,
          run,
        );
        if (out && typeof out === "object" && "later" in out && out.later) {
          entrySeq += 1;
          laterId = `later_${entrySeq}`;
          const id = laterId;
          storyMeta.get(s)?.lock();
          laterControllers.set(id, stop);
          Promise.resolve(out.later).then(
            (lateRes) => {
              laterControllers.delete(id);
              if (stop.signal.aborted) return;
              send({ t: "toolLater", laterId: id, ok: true, r: lateRes ?? {} });
            },
            (err) => {
              laterControllers.delete(id);
              if (stop.signal.aborted) return;
              send({
                t: "toolLater",
                laterId: id,
                ok: false,
                e: String(err instanceof Error ? err.message : err),
              });
            },
          );
          const { later: _later, ...rest } = out;
          return { ...rest, laterId: id };
        }
        return out;
      });
    },
    toolDisplay: async (input) => {
      const tool = need(tools.get(input.name as string), "such tool");
      if (!tool.display || tool.display === "hidden") return { r: null };
      return { r: await tool.display.render(input.call as ToolCall) };
    },
    toolAction: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => {
        const tool = need(tools.get(input.name as string), "such tool");
        if (!tool.display || tool.display === "hidden") return undefined;
        return tool.display.onAction?.(input.action as Action, s, input.call as ToolCall);
      }),
    messageAction: (input, signal, job) =>
      withStory(story(input), signal, job, async (s) => {
        for (const handler of messageActions) {
          await handler(input.action as Action, s);
        }
      }),
    command: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(commands.get(input.name as string), "such command").execute(input.args as string, s),
      ),
    button: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(buttons.get(input.id as string), "such button").onPress(s),
      ),
    part: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => {
        const id = input.id as string;
        const entry = need(findPart(id), "such part");
        if (entry.rule.how === "hide") return null;
        return entry.rule.render(s, (input.info ?? {}) as PartInfo);
      }),
    partAction: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => {
        const id = input.id as string;
        const entry = need(findPart(id), "such part");
        if (entry.rule.how === "hide") return undefined;
        return entry.rule.onAction?.(input.action as Action, s, (input.info ?? {}) as PartInfo);
      }),
    marks: async (input) => {
      const entry = need(marks.get(input.id as string), "such mark");
      const out = await entry.find(String(input.text ?? ""));
      return { r: Array.isArray(out) ? out : [] };
    },
    markAction: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => {
        const entry = need(marks.get(input.id as string), "such mark");
        return entry.onAction?.(input.action as Action, s, (input.info ?? {}) as PartInfo);
      }),
    panel: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(panels.get(input.id as string), "such panel").render(
          s,
          (input.data ?? null) as JsonValue,
        ),
      ),
    panelAction: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(panels.get(input.id as string), "such panel").onAction?.(input.action as Action, s),
      ),
    page: async (input) => ({
      r: await need(pages.get(input.id as string), "such page").render?.(),
    }),
    pageAction: async (input) => ({
      r: await need(pages.get(input.id as string), "such page").onAction?.(input.action as Action),
    }),
    storyRun: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(storyRunMap.get(input.runId as string), "such story.run")(s),
      ),
    sharedAllow: (input, signal, job) =>
      withStory(story(input), signal, job, (s) =>
        need(sharedAllow.get(input.name as string), "shared handler")(
          input.wanted as JsonValue,
          input.from as { addonId: string },
          s,
        ),
      ),
    sharedOffer: async (input) => ({
      r: await need(sharedOffers.get(input.name as string), "shared function")(
        input.input as JsonValue,
        input.from as { addonId: string },
      ),
    }),
    recall: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => need(memory, "memory").recall(s)),
    learn: (input, signal, job) =>
      withStory(story(input), signal, job, (s) => need(memory, "memory").learn?.(s)),
    catalog: async (input) => ({
      r: await need(catalog, "catalog").list(input.query as { text: string; page: number }),
    }),
    download: async (input) => ({
      r: await need(catalog, "catalog").download(input.id as string),
    }),
    pictureWrite: async (input) => ({
      r: await need(pictureWriters.get(input.id as string), "such picture writer").write(
        input.scene as PictureScene,
      ),
    }),
    paint: async (input) => ({
      r: await need(painters.get(input.id as string), "such painter").paint(
        input.request as PictureRequest,
      ),
    }),
    syncList: async (input) => ({
      r: await need(syncStorages.get(input.id as string), "such sync storage").list(
        input.folder as string,
      ),
    }),
    syncRead: async (input) => {
      const found = await need(syncStorages.get(input.id as string), "such sync storage").read(
        input.path as string,
        input.tag as string | undefined,
      );
      if (found === null || found === "same") return { r: found };
      return {
        r: { bytes: toBase64(found.bytes), ...(found.tag !== undefined && { tag: found.tag }) },
      };
    },
    syncWrite: async (input) => ({
      r: await need(syncStorages.get(input.id as string), "such sync storage").write(
        input.path as string,
        fromBase64(input.bytes as string),
      ),
    }),
    syncDelete: async (input) => {
      await need(syncStorages.get(input.id as string), "such sync storage").delete(
        input.path as string,
      );
      return { r: null };
    },
    upgrade: async (input) => ({
      r: need(upgrade, "converter for older state")(
        input.value as JsonValue,
        input.version as number,
      ),
    }),
  };

  /** Counts listeners that go on after they were called. */
  const hear = (result: unknown) => {
    if (!(result instanceof Promise)) return;
    listening += 1;
    const end = () => {
      listening -= 1;
    };
    result.then(end, end);
  };

  port.onmessage = (event) => {
    const message = JSON.parse(event.data as string) as Data & {
      id: number;
      t: string;
      job?: string;
    };
    if (message.t === "call") {
      const stop = new AbortController();
      running.set(message.id, stop);
      const job = message.job;
      Promise.resolve()
        .then(() => {
          const prev = activeJob;
          activeJob = job;
          try {
            return need(handlers[message.m as string], "such call")(
              message.a as Data,
              stop.signal,
              job,
            );
          } finally {
            activeJob = prev;
          }
        })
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
    } else if (message.t === "cancelLater") {
      const id = String(message.laterId ?? "");
      laterControllers.get(id)?.abort();
      laterControllers.delete(id);
    } else if (message.t === "reply") {
      const wait = waiting.get(message.id);
      waiting.delete(message.id);
      if (!wait) return;
      const error = message.e as { code: InnSdkErrorCode; message: string; details?: unknown };
      activeJob = wait.job;
      if (error) wait.reject(fail(error.code, error.message, error.details));
      else wait.resolve(message.r as never);
      const restored = wait.job;
      queueMicrotask(() =>
        queueMicrotask(() => {
          if (activeJob === restored) activeJob = undefined;
        }),
      );
    } else if (message.t === "event") {
      const prev = activeJob;
      activeJob = undefined;
      try {
        for (const listener of [...(listeners.get(message.name as string) ?? [])]) {
          try {
            hear(listener(message.d as never));
          } catch (error) {
            console.error(`[${init.addonId}] listener for ${String(message.name)} failed`, error);
          }
        }
      } finally {
        activeJob = prev;
      }
    } else if (message.t === "frame") {
      const prev = activeJob;
      activeJob = undefined;
      try {
        const from: FrameCopy = {
          copy: String(message.copy ?? ""),
          messageId: (message.messageId as string | null) ?? null,
        };
        for (const listener of [...(frameListeners.get(message.frame as string) ?? [])]) {
          try {
            hear(listener(message.d as JsonValue, from));
          } catch (error) {
            console.error(`[${init.addonId}] frame listener failed`, error);
          }
        }
      } finally {
        activeJob = prev;
      }
    }
  };
}
