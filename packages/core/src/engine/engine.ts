import type { PlatformBridge } from "@thelazyinn/platform";
import type { JsonValue } from "@thelazyinn/sdk";
import type { Choice, SyncStorage } from "knapsync";
import { Addons, type BundledAddon } from "../addons/host.js";
import type { Sandbox } from "../addons/protocol.js";
import {
  createBackup,
  currentCounts,
  type OpenedBackup,
  readBackup,
  restoreBackup,
} from "../backup/backup.js";
import {
  type Clock,
  openStore,
  type StartupReport,
  Store,
  startupCleanup,
  systemClock,
} from "../db/store.js";
import { cleanupCharacter, rewriteCharacterField, rewritePersonaField } from "../library/assist.js";
import { storeFile } from "../library/characters.js";
import { Lore, takeOverLoreAddon } from "../lore/lore.js";
import { PatternRunner, type PatternWorker } from "../lore/patterns.js";
import { Memory } from "../memory/memory.js";
import { Backdrops } from "../pictures/backdrop.js";
import { PictureStudio } from "../pictures/studio.js";
import { tidyPreset } from "../presets/tidy.js";
import { ADAPTERS, abilitiesOf, adapterFor, serviceOf } from "../services/adapters.js";
import { checkWorkflow } from "../services/comfyui.js";
import type { Ability, Connection } from "../services/types.js";
import type { SoundSection, SoundSource } from "../sounds/pack.js";
import { SoundShelf } from "../sounds/shelf.js";
import { Soundscape } from "../sounds/soundscape.js";
import { Listener } from "../speech/listener.js";
import { Reader } from "../speech/reader.js";
import { StoryWords } from "../speech/story-words.js";
import { Talk } from "../speech/talk.js";
import type { DeviceKind } from "../sync/device.js";
import type { StorageInput } from "../sync/storage.js";
import { AppSync, forgetSync } from "../sync/sync.js";
import { Ai, type Generation, keyHeader, type ModelRef, PROTOCOLS, type Protocol } from "./ai.js";
import { Chats } from "./chats.js";
import { EngineError, toEngineError } from "./errors.js";
import { type EngineEvents, Events } from "./events.js";
import { type HiddenPromptKey, hiddenPromptStatement, hiddenPrompts } from "./hidden-prompts.js";
import { Library, type SharedFile } from "./library.js";
import { canvasPictures, type Pictures } from "./pictures.js";
import { MODEL_SETTINGS, readSettings, type Settings, settingsStatements } from "./settings.js";
import { StorySetup } from "./setup.js";
import { Turns } from "./turns.js";

export type EngineOptions = {
  platform: PlatformBridge;
  appVersion: string;
  clock?: Clock;
  pictures?: Pictures;
  bundledAddons?: readonly BundledAddon[];
  /** Where addons run. Without it they stay off. */
  sandbox?: Sandbox;
  /** Starts a worker for lorebook search patterns. Without it, entries that use them stay out. */
  patternWorker?: () => PatternWorker;
  /** Where to sync to. */
  syncStorage?: SyncStorage;
  /** The relay a new sync code points at. */
  syncRelay?: string;
  /** Where the shared model database is. Without it, models have only what their service says. */
  modelDatabase?: string;
  /** Background sounds and sound effects. Without it, stories stay silent. */
  sounds?: SoundSource;
  /** How slow a sync passphrase is made to guess. Lowered in tests. */
  syncPassphraseRounds?: number;
  /** Lets connections to addresses on this device or network sync, as tests need. */
  syncLocalConnections?: boolean;
  /** Optional overrides for Google Drive's sign-in helper and API base. */
  syncDrive?: { helperUrl?: string; apiBase?: string };
  /** How long a reply waits for memory search before going on without it. Lowered in tests. */
  memorySearchTimeoutMs?: number;
  /** How long a reply waits for an addon's prompt hook before giving up. Lowered in tests. */
  addonInjectTimeoutMs?: number;
};

export type StartResult =
  | { status: "ready"; persistent: boolean; startup: StartupReport; settings: Settings }
  | { status: "inUse" }
  | { status: "tooNew" }
  | { status: "failed"; message: string };

type Parts = {
  store: Store;
  ai: Ai;
  turns: Turns;
  library: Library;
  chats: Chats;
  addons: Addons;
  studio: PictureStudio;
  backdrops: Backdrops;
  reader: Reader;
  listener: Listener;
  talk: Talk;
  sounds: Soundscape;
  storyWords: StoryWords;
  setup: StorySetup;
  lore: Lore;
  memory: Memory;
  sync: AppSync;
};

const MAX_FILE = 25 * 1024 ** 2;

/** The one door between the screens and everything behind them. */
export function createEngine(options: EngineOptions) {
  const { platform } = options;
  const clock = options.clock ?? systemClock;
  const pictures = options.pictures ?? canvasPictures;
  const events = new Events();
  let parts: Parts | undefined;
  let openedBackup: { id: string; backup: OpenedBackup } | undefined;

  const on = (): Parts => {
    if (!parts) throw new EngineError("IN_USE", "The app isn't open in this window");
    return parts;
  };

  let starting: Promise<StartResult> | undefined;
  let started: StartResult | undefined;

  const close = async () => {
    const old = parts;
    await old?.talk.close();
    await old?.sounds.shelf.close();
    await old?.turns.stopAll();
    await old?.memory.close();
    old?.addons.stopAll();
    old?.lore.close();
    old?.turns.checks.close();
    await old?.sync.close();
    parts = undefined;
    started = undefined;
  };
  events.on("changed", (change) => {
    const { what, by } = change;
    void parts?.turns.checks.changed(change).catch(() => undefined);
    if (what === "lorebooks" || what === "chats" || what === "characters") parts?.lore.forget();
    if (what === "connections" || what === "models") parts?.reader.forget();
    const actor = by ?? { kind: "user" as const };
    if (what === "lorebooks") {
      parts?.addons.emitFeed("library.changed", { what: "lorebooks" }, actor);
    }
    if (what === "presets") {
      parts?.addons.emitFeed("library.changed", { what: "presets" }, actor);
    }
  });

  events.on("turn", ({ stage, chatId, isDraft }) => {
    if (stage === "ended" && !isDraft) void parts?.listener.replied(chatId).catch(() => undefined);
  });

  platform.db.onReleaseRequested(async () => {
    await close();
    events.emit("released", { reason: "takenOver" });
  });
  platform.db.onClosed(() => {
    if (!parts) return;
    parts.addons.stopAll();
    parts.lore.close();
    void parts.memory.close();
    parts.turns.checks.close();
    void parts.sync.close();
    parts = undefined;
    started = undefined;
    events.emit("released", { reason: "closed" });
  });

  const start = async (takeOver = false): Promise<StartResult> => {
    if (!takeOver && started) return started;
    if (!takeOver && starting) return starting;
    const run = (async (): Promise<StartResult> => {
      await starting?.catch(() => undefined);
      if (!takeOver && started) return started;
      await close();
      let opened: Awaited<ReturnType<typeof openStore>>;
      try {
        opened = await openStore(platform.db, { takeOver });
      } catch (error) {
        return { status: "failed", message: toEngineError(error).message };
      }
      if (opened.status === "failed") return { status: "failed", message: opened.message };
      if (opened.status !== "ready") return { status: opened.status };
      const store = new Store(platform.db, clock);
      const ai = new Ai(
        store,
        platform,
        options.modelDatabase === undefined
          ? undefined
          : {
              address: options.modelDatabase,
              onNews: (id) => events.changed("models", id),
            },
      );
      const library = new Library(store, platform, events, pictures);
      const turns = new Turns(store, platform, ai, events);
      const chats = new Chats(store, events, turns, library);
      const setup = new StorySetup(store, ai, turns, events);
      const studio = new PictureStudio(store, platform, events, pictures, ai, turns);
      const reader = new Reader(store, platform, events, ai, turns);
      const storyWords = new StoryWords(store, turns, events);
      const listener = new Listener(store, platform, ai, turns, storyWords);
      const backdrops = new Backdrops({ store, ai, turns }, studio);
      const shelf = new SoundShelf(store, platform, events, options.sounds);
      const sounds = new Soundscape({ store, ai, turns }, events, chats, setup, shelf);
      const talk = new Talk(store, events, turns, chats, reader, listener, backdrops, sounds);
      const addons = new Addons(
        store,
        platform,
        events,
        library,
        turns,
        options.bundledAddons ?? [],
        options.sandbox,
        options.addonInjectTimeoutMs,
      );
      const lore = new Lore(
        store,
        library,
        events,
        options.patternWorker && new PatternRunner(options.patternWorker),
      );
      turns.addons = addons;
      const memory = new Memory(store, ai, turns, events, options.memorySearchTimeoutMs);
      turns.lore = lore;
      turns.memory = memory;
      chats.memory = memory;
      turns.studio = studio;
      turns.setup = setup;
      chats.setup = setup;
      chats.addons = addons;
      addons.chats = chats;
      const sync = new AppSync({
        platform,
        store,
        events,
        addons,
        storage: options.syncStorage,
        relay: options.syncRelay,
        drive: options.syncDrive,
        passphraseRounds: options.syncPassphraseRounds,
        isLocalSynced: options.syncLocalConnections,
        refreshModels: (id) => ai.refreshModels(id),
      });
      addons.syncSecret = (addonId, name) => sync.secrets.changed(addonId, name);
      turns.keyHint = (id) => sync.keyHint(id);
      try {
        // Before the first write, so that nothing the start-up changes is missed.
        await sync.resume();
        const startup = await startupCleanup(store, platform.files, await sync.neededFiles(), () =>
          shelf.hashes(),
        );
        await library.seed();
        const taken = await takeOverLoreAddon(store);
        if (taken.length > 0) await store.batch(taken);
        await addons.seed();
        const settings = await readSettings(store);
        parts = {
          store,
          ai,
          turns,
          library,
          chats,
          addons,
          studio,
          backdrops,
          reader,
          listener,
          talk,
          sounds,
          storyWords,
          setup,
          lore,
          memory,
          sync,
        };
        void addons.startAll().catch(() => undefined);
        void turns.checks.start().catch(() => undefined);
        sync.start();
        const result: StartResult = {
          status: "ready",
          persistent: opened.persistent,
          startup,
          settings,
        };
        started = result;
        return result;
      } catch (error) {
        return { status: "failed", message: toEngineError(error).message };
      }
    })().finally(() => {
      if (starting === run) starting = undefined;
    });
    starting = run;
    return run;
  };

  const saveSettings = async (changes: Partial<Settings>) => {
    const { store } = on();
    const statements = settingsStatements(store, changes);
    if (statements.length > 0) await store.batch(statements);
    if (changes.rememberStories === false) await on().memory.stopUnwanted();
    events.changed("settings");
  };

  /** Before a device with stories of its own takes in another device's. */
  const keepSafetyCopy = async () => {
    const { store } = on();
    const [found] = await store.all("SELECT 1 AS n FROM chats LIMIT 1");
    if (!found || (await on().sync.status()).state !== "off") return;
    await close();
    try {
      await platform.db.createWork("main");
      await platform.db.promoteWork("sync");
    } finally {
      await start();
    }
  };

  const requests = {
    "app.start": (_: undefined) => start(),
    "app.takeOver": (_: undefined) => start(true),
    "settings.get": (_: undefined) => readSettings(on().store),
    "settings.set": saveSettings,

    "chats.list": (input: Parameters<Chats["list"]>[0]) => on().chats.list(input),
    "chats.create": (input: Parameters<Chats["create"]>[0]) => on().chats.create(input),
    "chats.addOpening": (input: Parameters<Chats["addOpening"]>[0]) => on().chats.addOpening(input),
    "chats.draftOpening": (input: Parameters<Turns["draftOpening"]>[0]) =>
      on().turns.draftOpening(input),
    "chats.open": (input: { id: string }) => {
      on().sync.look();
      return on().chats.open(input.id);
    },
    "chats.undoSetup": (input: { id: string }) => on().setup.undo(input.id),
    "chats.dismissSetup": async (input: { id: string }) => on().setup.dismiss(input.id),
    "chats.update": (input: Parameters<Chats["update"]>[0]) => on().chats.update(input),
    "chats.fork": (input: Parameters<Chats["fork"]>[0]) => on().chats.fork(input),
    "chats.delete": (input: { ids: string[] }) => on().chats.delete(input.ids),
    "chats.search": (input: { query: string }) => on().chats.search(input.query),
    "chats.export": (input: Parameters<Chats["export"]>[0]) => on().chats.export(input),
    "folders.list": (_: undefined) => on().chats.folders(),
    "folders.save": (input: Parameters<Chats["saveFolder"]>[0]) => on().chats.saveFolder(input),
    "folders.reorder": (input: { ids: string[] }) => on().chats.reorderFolders(input.ids),
    "folders.delete": (input: Parameters<Chats["deleteFolder"]>[0]) =>
      on().chats.deleteFolder(input),

    "messages.page": (input: Parameters<Chats["page"]>[0]) => on().chats.page(input),
    "messages.edit": (input: Parameters<Chats["editMessage"]>[0]) => on().chats.editMessage(input),
    "messages.delete": (input: Parameters<Chats["deleteMessage"]>[0]) =>
      on().chats.deleteMessage(input),
    "messages.restore": (input: Parameters<Chats["restoreMessage"]>[0]) =>
      on().chats.restoreMessage(input),
    "messages.select": (input: Parameters<Chats["selectMessage"]>[0]) =>
      on().chats.selectMessage(input),

    "turn.send": (input: Parameters<Turns["send"]>[0]) => on().turns.send(input),
    "turn.reply": (input: Parameters<Turns["reply"]>[0]) => on().turns.reply(input),
    "turn.regenerate": (input: Parameters<Turns["regenerate"]>[0]) => on().turns.regenerate(input),
    "turn.continue": (input: Parameters<Turns["continue"]>[0]) => on().turns.continue(input),
    "turn.stop": (input: { chatId: string }) => on().turns.stop(input.chatId),
    "turn.undo": (input: { chatId: string }) => on().turns.undo(input.chatId),
    "turn.writeAsMe": (input: { chatId: string }) => on().turns.writeAsMe(input),
    "turn.skipAddons": (input: { chatId: string }) => on().turns.skipAddons(input.chatId),
    "turn.saveAgain": (input: { chatId: string }) => on().turns.saveAgain(input.chatId),

    "cast.add": (input: Parameters<Chats["addCharacter"]>[0]) => on().chats.addCharacter(input),
    "cast.update": (input: Parameters<Chats["updateMember"]>[0]) => on().chats.updateMember(input),
    "cast.reorder": (input: Parameters<Chats["reorderCast"]>[0]) => on().chats.reorderCast(input),
    "cast.remove": (input: Parameters<Chats["removeMember"]>[0]) => on().chats.removeMember(input),
    "cast.replace": (input: Parameters<Chats["replaceMember"]>[0]) =>
      on().chats.replaceMember(input),
    "cast.setPersona": (input: Parameters<Chats["setPersona"]>[0]) => on().chats.setPersona(input),

    "notes.save": (input: Parameters<Chats["saveNote"]>[0]) => on().chats.saveNote(input),
    "notes.delete": (input: Parameters<Chats["deleteNote"]>[0]) => on().chats.deleteNote(input),
    "draft.save": (input: Parameters<Chats["saveDraft"]>[0]) => on().chats.saveDraft(input),

    "memory.measure": (input: { chatId: string }) => on().turns.measure(input.chatId),
    "memory.read": (input: { chatId: string }) => on().memory.read(input.chatId),
    "memory.state": async (input: { chatId: string }) => on().memory.state(input.chatId),
    "memory.save": (input: Parameters<Memory["save"]>[0]) => on().memory.save(input),
    "memory.pin": (input: Parameters<Memory["pin"]>[0]) => on().memory.pin(input),
    "memory.delete": (input: Parameters<Memory["delete"]>[0]) => on().memory.delete(input),
    "memory.retry": (input: Parameters<Memory["retry"]>[0]) => on().memory.retry(input),
    "memory.setStart": (input: Parameters<Chats["setStart"]>[0]) => on().chats.setStart(input),

    "prompt.lastSent": (input: { chatId: string }) => on().chats.lastSent(input.chatId),
    "prompt.overrides.list": (_: undefined) => hiddenPrompts(on().store),
    "prompt.overrides.save": async (input: { key: HiddenPromptKey; text: string }) => {
      await on().store.batch([hiddenPromptStatement(on().store, input.key, input.text)]);
      events.changed("settings");
    },
    "prompt.overrides.reset": async (input: { key: HiddenPromptKey }) => {
      await on().store.batch([hiddenPromptStatement(on().store, input.key, null)]);
      events.changed("settings");
    },

    "characters.list": (_: undefined) => on().library.characters(),
    "characters.get": (input: { id: string }) => on().library.character(input.id),
    "characters.save": (input: Parameters<Library["saveCharacter"]>[0]) =>
      on().library.saveCharacter(input),
    "characters.delete": (input: { id: string }) => on().library.deleteCharacter(input.id),
    "characters.cleanup": (input: Parameters<typeof cleanupCharacter>[1]) =>
      cleanupCharacter(on(), input),
    "characters.rewriteField": (input: Parameters<typeof rewriteCharacterField>[1]) =>
      rewriteCharacterField(on(), input),
    "personas.list": (_: undefined) => on().library.personas(),
    "personas.save": (input: Parameters<Library["savePersona"]>[0]) =>
      on().library.savePersona(input),
    "personas.draft": async (
      input: Parameters<PictureStudio["draftPersona"]>[0] & { characterId: string | null },
    ) =>
      on().studio.draftPersona(
        input,
        input.characterId ? await on().library.character(input.characterId) : undefined,
      ),
    "personas.rewriteField": (input: Parameters<typeof rewritePersonaField>[1]) =>
      rewritePersonaField(on(), input),
    "personas.delete": (input: { id: string }) => on().library.deletePersona(input.id),
    "presets.list": (_: undefined) => on().library.presets(),
    "presets.get": (input: { id: string }) => on().library.preset(input.id),
    "presets.layered": (input: { presetId?: string; chatId?: string }) =>
      on().addons.layeredPresetForScreen(input),
    "presets.setAddonEnabled": (input: { presetId: string; addonId: string; enabled: boolean }) =>
      on().addons.setPresetAddonEnabled(input),
    "presets.save": (input: { id?: string; preset: unknown }) => on().library.savePreset(input),
    "presets.saveDefaults": (input: {
      id: string;
      values: Parameters<Library["savePresetDefaults"]>[1];
    }) => on().library.savePresetDefaults(input.id, input.values),
    "presets.tidy": (input: Parameters<typeof tidyPreset>[1]) => tidyPreset(on(), input),
    "presets.delete": (input: { id: string }) => on().library.deletePreset(input.id),
    "lorebooks.list": (_: undefined) => on().library.lorebooks(),
    "lorebooks.get": (input: { id: string }) => on().library.lorebook(input.id),
    "lorebooks.save": (input: Parameters<Library["saveLorebook"]>[0]) =>
      on().library.saveLorebook(input),
    "lorebooks.setLinks": (input: Parameters<Library["setLorebookLinks"]>[0]) =>
      on().library.setLorebookLinks(input),
    "lorebooks.delete": (input: { id: string }) => on().library.deleteLorebook(input.id),
    "lore.inUse": (input: { chatId: string }) => on().lore.inUse(input.chatId),
    "lore.setOnHere": (input: Parameters<Lore["setOnHere"]>[0]) => on().lore.setOnHere(input),
    "themes.list": (_: undefined) => on().library.themes(),
    "themes.save": (input: Parameters<Library["saveTheme"]>[0]) => on().library.saveTheme(input),
    "themes.delete": (input: { id: string }) => on().library.deleteTheme(input.id),
    "savedTexts.list": (_: undefined) => on().library.savedTexts(),
    "savedTexts.save": (input: Parameters<Library["saveText"]>[0]) => on().library.saveText(input),
    "savedTexts.delete": (input: { id: string }) => on().library.deleteText(input.id),
    "library.usedBy": (input: { kind: Parameters<Library["usedBy"]>[0]; id: string }) =>
      on().library.usedBy(input.kind, input.id),
    "library.import": (input: { file: SharedFile; choice?: "keepBoth" | "replace" }) =>
      on().library.importItem(input.file, { choice: input.choice }),
    "library.export": (input: Parameters<Library["exportItem"]>[0]) =>
      on().library.exportItem(input),

    /** The services with an adapter, and what the app can do with each. */
    "connections.services": async (_: undefined) =>
      ADAPTERS.map((adapter) => ({
        id: adapter.id,
        name: adapter.name,
        protocol: adapter.protocol,
        baseUrl: adapter.baseUrl,
        usesKey: adapter.usesKey,
        isLocal: adapter.isLocal === true,
        keyPage: adapter.keyPage ?? null,
        can: abilitiesOf(adapter),
        isUntried: adapter.isUntried === true,
      })),
    "connections.list": async (_: undefined) => {
      const list = await on().ai.connections();
      return Promise.all(
        list.map(async (connection) => ({
          ...connection,
          can: abilitiesOf(adapterFor(connection)),
          hasKey: connection.usesKey && (await platform.vault.hasSecret(connection.id)),
        })),
      );
    },
    "connections.save": async (input: {
      id?: string;
      name: string;
      /** An adapter's id. Worked out from the address when left out. */
      service?: string;
      protocol: Protocol;
      baseUrl: string;
      usesKey: boolean;
      key?: string;
    }) => {
      const { store, ai } = on();
      const name = input.name.trim();
      const baseUrl = checkAddress(input.baseUrl);
      if (!name) throw new EngineError("INVALID", "A connection needs a name");
      if (!PROTOCOLS.includes(input.protocol)) throw new EngineError("INVALID", "Unknown kind");
      const service = input.service ? serviceOf({ ...input, baseUrl }) : "";
      const old = input.id ? await ai.connection(input.id) : undefined;
      const id = input.id ?? store.id();
      const now = store.now();
      const key = input.key?.trim();
      const origin = new URL(baseUrl).origin;
      if (key && input.usesKey) {
        await platform.vault.saveSecret(id, {
          secret: key,
          origin,
          ...keyHeader({ service, baseUrl, protocol: input.protocol }),
        });
      } else if (
        old &&
        (!input.usesKey ||
          new URL(old.baseUrl).origin !== origin ||
          old.protocol !== input.protocol)
      ) {
        // A key belongs to one server, so a new address needs it typed again.
        await platform.vault.deleteSecret(id);
      }
      await store.batch([
        {
          sql: `INSERT INTO connections (id, name, service, protocol, baseUrl, usesKey, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET name = excluded.name, service = excluded.service, protocol = excluded.protocol, baseUrl = excluded.baseUrl, usesKey = excluded.usesKey, updatedAt = excluded.updatedAt`,
          params: [id, name, service, input.protocol, baseUrl, input.usesKey ? 1 : 0, now, now],
        },
      ]);
      const { secrets } = on().sync;
      if (key && input.usesKey) await secrets.publish("connection", id);
      else await secrets.withdrawIfGone(id);
      events.changed("connections", id);
      return { id };
    },
    "connections.delete": async (input: { id: string }) => {
      const { store, sync } = on();
      await platform.vault.deleteSecret(input.id);
      await sync.secrets.withdraw("connection", input.id);
      await store.batch([
        ...store.unrecorded([
          {
            sql: "UPDATE chats SET connectionId = NULL, modelId = NULL WHERE connectionId = ?",
            params: [input.id],
          },
          {
            sql: "UPDATE chat_participants SET connectionId = NULL, modelId = NULL WHERE connectionId = ?",
            params: [input.id],
          },
        ]),
        { sql: "DELETE FROM model_catalog WHERE connectionId = ?", params: [input.id] },
        { sql: "DELETE FROM model_settings WHERE connectionId = ?", params: [input.id] },
        {
          sql: "DELETE FROM settings WHERE key IN (SELECT value FROM json_each(?)) AND json_extract(valueJson, '$.connectionId') = ?",
          params: [JSON.stringify(MODEL_SETTINGS), input.id],
        },
        { sql: "DELETE FROM connections WHERE id = ?", params: [input.id] },
      ]);
      events.changed("connections", input.id);
      events.changed("settings");
    },
    /** Asks the service for its models, which also proves that the address and key work. */
    "connections.test": async (input: { id: string }) => {
      const models = await on().ai.refreshModels(input.id);
      events.changed("models", input.id);
      return { models };
    },
    "models.list": (input: { connectionId: string; ability?: Ability }) =>
      on().ai.modelsWithOthers(input.connectionId, input.ability),
    "models.get": async (input: ModelRef) => {
      const ready = await on().ai.ready(input);
      return {
        name: ready.model.name,
        info: ready.info,
        knowsSize: ready.knowsSize,
        knowsPrice: ready.knowsPrice,
        memoryLimit: ready.memoryLimit,
        generation: ready.generation,
      };
    },
    "models.saveSettings": async (
      input: ModelRef & {
        contextWindow?: number | null;
        memoryLimit?: number | null;
        inputPrice?: number | null;
        outputPrice?: number | null;
        generation?: Generation;
      },
    ) => {
      const { store } = on();
      const { connectionId, modelId, generation, ...numbers } = input;
      const sets: Record<string, string | number | null> = {};
      for (const [name, value] of Object.entries(numbers)) {
        if (value !== undefined && value !== null && !(Number.isFinite(value) && value >= 0)) {
          throw new EngineError("INVALID", `${name} must be a number`);
        }
        if (value !== undefined) sets[name] = value;
      }
      if (generation) sets.generationJson = JSON.stringify(generation);
      await store.batch([
        {
          sql: `INSERT INTO model_settings (connectionId, modelId, updatedAt) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
          params: [connectionId, modelId, store.now()],
        },
        ...Object.entries(sets)
          .filter(([name]) => MODEL_COLUMNS.has(name))
          .map(([name, value]) => ({
            sql: `UPDATE model_settings SET ${name} = ?, updatedAt = ? WHERE connectionId = ? AND modelId = ?`,
            params: [value, store.now(), connectionId, modelId],
          })),
      ]);
      events.changed("models", connectionId);
    },

    "pictures.list": (input: Parameters<PictureStudio["list"]>[0]) => on().studio.list(input),
    "pictures.remove": (input: { id: string }) => on().studio.remove(input.id),
    "pictures.draft": (input: Parameters<PictureStudio["draft"]>[0]) => on().studio.draft(input),
    "pictures.paint": (input: Parameters<PictureStudio["paint"]>[0]) => on().studio.paint(input),
    "pictures.draftLooks": (input: Parameters<PictureStudio["draftLooks"]>[0]) =>
      on().studio.draftLooks(input),
    "pictures.painter": (_: undefined) => on().studio.about(),
    "pictures.checkWorkflow": async (input: { text: string }) => checkWorkflow(input.text),
    "pictures.try": (_: undefined) => on().studio.try(),
    "pictures.draftCharacter": (input: Parameters<PictureStudio["draftCharacter"]>[0]) =>
      on().studio.draftCharacter(input),
    "pictures.draftPortrait": (input: Parameters<PictureStudio["draftPortrait"]>[0]) =>
      on().studio.draftPortrait(input),
    "pictures.paintCharacter": (input: Parameters<PictureStudio["paintCharacter"]>[0]) =>
      on().studio.paintCharacter(input),
    "pictures.usePortrait": (input: Parameters<PictureStudio["usePortrait"]>[0]) =>
      on().studio.usePortrait(input),

    "dictation.about": (_: undefined) => on().listener.about(),
    "dictation.write": (input: Parameters<Listener["write"]>[0]) => on().listener.write(input),
    "dictation.words": ({ chatId }: { chatId: string }) => on().storyWords.list(chatId),
    "dictation.saveWords": ({ chatId, words }: { chatId: string; words: string[] }) =>
      on().storyWords.save(chatId, words),
    "speech.about": (input: { isTalk?: boolean } | undefined) => on().reader.about(input),
    "speech.voices": (input: { isTalk?: boolean } | undefined) => on().reader.voices(input),
    "speech.cast": (input: { chatId: string; isTalk?: boolean }) => on().reader.cast(input),
    "speech.keepCast": ({ chatId }: { chatId: string }) => on().reader.keepCast(chatId),
    "speech.voiceOf": (input: Parameters<Reader["voiceOf"]>[0]) => on().reader.voiceOf(input),
    "speech.setVoice": (input: Parameters<Reader["setVoice"]>[0]) => on().reader.setVoice(input),
    /** Sound to play, made only as fast as it is taken. Cancel the stream to stop. */
    "speech.read": (input: Parameters<Reader["read"]>[0]) => on().reader.read(input),
    "speech.try": (input: Parameters<Reader["try"]>[0]) => on().reader.try(input),

    /** Voice mode. The app plays the lines and says how much was heard. */
    "talk.open": (input: Parameters<Talk["open"]>[0]) => on().talk.open(input),
    "talk.backdrop": ({ chatId }: { chatId: string }) => on().backdrops.latest(chatId),
    "talk.write": (input: Parameters<Talk["write"]>[0]) => on().talk.write(input),
    "talk.say": (input: Parameters<Talk["say"]>[0]) => on().talk.say(input),
    "talk.cut": (input: Parameters<Talk["cut"]>[0]) => on().talk.cut(input),

    /** Background sounds and effects. Null when this app has none. */
    "sounds.about": ({ sections }: { sections: SoundSection[] }) =>
      on().sounds.shelf.about(sections),
    "sounds.download": ({ sections }: { sections: SoundSection[] }) =>
      on().sounds.shelf.download(sections),
    "sounds.stop": (_: undefined) => on().sounds.shelf.stop(),
    "sounds.remove": (_: undefined) => on().sounds.shelf.remove(),
    /** What belongs behind the story now. `sounds.look` finds it out. */
    "sounds.scene": async ({ chatId }: { chatId: string }) => on().sounds.scene(chatId),
    "sounds.look": ({ chatId }: { chatId: string }) => on().sounds.look(chatId),
    "sounds.file": ({ id }: { id: string }) => on().sounds.file(id),

    "keys.status": (_: undefined) => platform.vault.status(),
    "keys.unlock": async (input: { passphrase: string }) => {
      await platform.vault.unlock(input.passphrase);
      // Sync waited for this.
      parts?.sync.start();
    },
    "keys.verifyPassphrase": (input: { passphrase: string }) =>
      platform.vault.verifyPassphrase(input.passphrase),
    "keys.setPassphrase": (input: { passphrase: string | null }) =>
      platform.vault.setPassphrase(input.passphrase),
    "keys.reset": async (_: undefined) => {
      await platform.vault.reset();
      events.changed("connections");
    },

    /** Pictures are redrawn smaller, which also removes hidden data such as a location. */
    /** Says which story is on screen. Addons may only read that one. */
    "chats.show": async (input: { id: string | null }) => on().addons.setOpenStory(input.id),
    "addons.list": (_: undefined) => on().addons.list(),
    "addons.inspect": (input: Parameters<Addons["inspect"]>[0]) => on().addons.inspect(input),
    "addons.install": (input: Parameters<Addons["install"]>[0]) => on().addons.install(input),
    "addons.dependents": (input: { id: string }) => on().addons.dependents(input.id),
    "addons.setEnabled": (input: Parameters<Addons["setEnabled"]>[0]) =>
      on().addons.setEnabled(input),
    "addons.setLimits": (input: Parameters<Addons["setLimits"]>[0]) => on().addons.setLimits(input),
    "addons.remove": (input: Parameters<Addons["remove"]>[0]) => on().addons.remove(input),
    "addons.press": (input: Parameters<Addons["press"]>[0]) => on().addons.press(input),
    "addons.part": (input: Parameters<Addons["part"]>[0]) => on().addons.part(input),
    "addons.partAction": (input: Parameters<Addons["partAction"]>[0]) =>
      on().addons.partAction(input),
    "addons.marks": (input: Parameters<Addons["marks"]>[0]) => on().addons.marks(input),
    "addons.markAction": (input: Parameters<Addons["markAction"]>[0]) =>
      on().addons.markAction(input),
    "addons.storyDraw": (input: { chatId: string }) => on().addons.storyDraw(input.chatId),
    "addons.setStoryEnabled": (input: Parameters<Addons["setStoryEnabled"]>[0]) =>
      on().addons.setStoryEnabled(input),
    "addons.panel": (input: Parameters<Addons["panel"]>[0]) => on().addons.panel(input),
    "addons.panelAction": (input: Parameters<Addons["panelAction"]>[0]) =>
      on().addons.panelAction(input),
    "addons.page": (input: Parameters<Addons["page"]>[0]) => on().addons.page(input),
    "addons.pageAction": (input: Parameters<Addons["pageAction"]>[0]) =>
      on().addons.pageAction(input),
    "addons.storyAddons": (input: { chatId: string }) => on().addons.storyAddons(input.chatId),
    "addons.saveStorySettings": (input: Parameters<Addons["saveStorySettings"]>[0]) =>
      on().addons.saveStorySettings(input),
    "addons.command": (input: Parameters<Addons["command"]>[0]) => on().addons.command(input),
    "addons.asset": (input: Parameters<Addons["asset"]>[0]) => on().addons.asset(input),
    "addons.frame": (input: Parameters<Addons["frame"]>[0]) => on().addons.frame(input),
    "addons.frameCall": (input: Parameters<Addons["frameCall"]>[0]) => on().addons.frameCall(input),
    "addons.frameMessage": async (input: Parameters<Addons["frameMessage"]>[0]) =>
      on().addons.frameMessage(input),
    "addons.notifyScreen": async (input: Parameters<Addons["notifyScreen"]>[0]) =>
      on().addons.notifyScreen(input),
    "addons.notifyTheme": async (input: Parameters<Addons["notifyTheme"]>[0]) =>
      on().addons.notifyTheme(input),
    "addons.saveSettings": (input: Parameters<Addons["saveSettings"]>[0]) =>
      on().addons.saveSettings(input),
    "addons.browse": (input: Parameters<Addons["browse"]>[0]) => on().addons.browse(input),
    "addons.download": (input: Parameters<Addons["download"]>[0]) => on().addons.download(input),
    "addons.approve": (input: { id: string }) => on().addons.approve(input.id),
    "addons.settings": (input: { addonId: string }) => on().addons.settings(input.addonId),
    "addons.answer": async (input: { askId: string; yes: boolean }) => on().addons.answer(input),
    "addons.windows": async (_: undefined) => on().addons.listWindows(),
    "addons.closeWindow": async (input: { addonId: string; id: string; answer?: JsonValue }) =>
      on().addons.closeWindow(input.addonId, input.id, input.answer),
    "addons.acceptWindowNotice": async (input: { addonId: string; id: string }) =>
      on().addons.acceptWindowNotice(input.addonId, input.id),
    "addons.saveWindowRect": (input: {
      addonId: string;
      id: string;
      rect: { x: number; y: number; width: number; height: number };
    }) => on().addons.saveWindowRect(input.addonId, input.id, input.rect),
    "addons.setAllowAutoOpen": (input: { addonId: string; allow: boolean }) =>
      on().addons.setAllowAutoOpen(input.addonId, input.allow),
    "addons.toolDisplay": (input: Parameters<Addons["toolDisplay"]>[0]) =>
      on().addons.toolDisplay(input),
    "addons.toolAction": (input: Parameters<Addons["toolAction"]>[0]) =>
      on().addons.toolAction(input),
    "addons.messageAction": (input: Parameters<Addons["messageAction"]>[0]) =>
      on().addons.messageAction(input),

    "files.add": async (input: { file: Blob }) => {
      if (input.file.size > MAX_FILE) {
        throw new EngineError("INVALID_FILE", "The picture is larger than 25 MB");
      }
      const { store } = on();
      const clean = await pictures.prepare(input.file, { maxSize: 1568 });
      const bytes = new Uint8Array(await clean.arrayBuffer());
      const saved = await storeFile(store, platform.files, bytes, clean.type);
      await store.batch([saved.statement]);
      return { hash: saved.hash, mimeType: clean.type };
    },
    "files.get": async (input: { hash: string }) => {
      const row = await on().store.one<{ mimeType: string }>(
        "SELECT mimeType FROM files WHERE hash = ?",
        [input.hash],
      );
      const blob = await platform.files.get(input.hash);
      if (!row || !blob) throw new EngineError("NOT_FOUND", "The picture is missing");
      return new Blob([blob], { type: row.mimeType });
    },

    "usage.summary": async (input: { since: number }) => {
      const { store } = on();
      const sums = `count(*) AS requests, coalesce(sum(inputTokens), 0) + coalesce(sum(cacheReadTokens), 0) + coalesce(sum(cacheWriteTokens), 0) AS inputTokens,
        coalesce(sum(outputTokens), 0) AS outputTokens, coalesce(sum(costUsd), 0) AS costUsd, sum(costSource = 'unknown') AS unknownCost`;
      type Sum = {
        requests: number;
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
        unknownCost: number | null;
      };
      const total = await store.one<Sum>(`SELECT ${sums} FROM usage_log WHERE createdAt >= ?`, [
        input.since,
      ]);
      const models = await store.all<Sum & { modelId: string; connectionName: string }>(
        `SELECT modelId, connectionName, ${sums} FROM usage_log WHERE createdAt >= ? GROUP BY modelId, connectionName ORDER BY costUsd DESC, requests DESC`,
        [input.since],
      );
      const stories = await store.all<Sum & { chatId: string | null; title: string | null }>(
        `SELECT u.chatId, c.title, ${sums.replaceAll("costUsd", "u.costUsd").replace("AS u.costUsd", "AS costUsd")} FROM usage_log u LEFT JOIN chats c ON c.id = u.chatId
         WHERE u.createdAt >= ? GROUP BY u.chatId ORDER BY costUsd DESC, requests DESC LIMIT 50`,
        [input.since],
      );
      const days = await store.all<{
        day: string;
        costUsd: number;
        requests: number;
        inputTokens: number;
        outputTokens: number;
        unknownCost: number | null;
      }>(
        `SELECT date(createdAt / 1000, 'unixepoch', 'localtime') AS day, coalesce(sum(costUsd), 0) AS costUsd, count(*) AS requests,
           coalesce(sum(inputTokens), 0) + coalesce(sum(cacheReadTokens), 0) + coalesce(sum(cacheWriteTokens), 0) AS inputTokens,
           coalesce(sum(outputTokens), 0) AS outputTokens, sum(costSource = 'unknown') AS unknownCost
         FROM usage_log WHERE createdAt >= ? GROUP BY day ORDER BY day`,
        [input.since],
      );
      return { total, models, stories, days };
    },

    "backup.create": async (_: undefined): Promise<SharedFile> => {
      if ((await on().sync.status()).state === "loading") {
        throw new EngineError("BUSY", "Pictures are still arriving from your other device");
      }
      const { name, bytes } = await createBackup(platform.db, platform.files, {
        appVersion: options.appVersion,
        clock,
      });
      return {
        name,
        content: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }),
      };
    },
    /** Reads a backup and says what is in it and what it would replace. Nothing changes yet. */
    "backup.inspect": async (input: { file: Blob }) => {
      const { store } = on();
      const backup = await readBackup(new Uint8Array(await input.file.arrayBuffer()));
      openedBackup = { id: store.id(), backup };
      return {
        id: openedBackup.id,
        createdAt: backup.manifest.createdAt,
        appVersion: backup.manifest.appVersion,
        counts: backup.manifest.counts,
        replaces: await currentCounts(platform.db),
      };
    },
    "backup.restore": async (input: { id: string }): Promise<StartResult> => {
      on();
      if (openedBackup?.id !== input.id) {
        throw new EngineError("NOT_FOUND", "Choose the backup again");
      }
      const { backup } = openedBackup;
      await close();
      try {
        const { strangeAddons } = await restoreBackup(platform.db, platform.files, backup);
        for (const id of strangeAddons) await platform.addonSecrets.delete(id);
        // The restored database has no sync, so the code goes too.
        if ((await platform.sync.status()) === "ready") await platform.sync.leave();
      } catch (error) {
        await start();
        throw error;
      }
      openedBackup = undefined;
      return start();
    },
    "sync.status": (_: undefined) => on().sync.status(),
    "sync.storage": (_: undefined) => on().sync.storage(),
    "sync.relay": (_: undefined) => on().sync.relay(),
    "sync.setRelay": (input: { address: string | null }) => on().sync.setRelay(input.address),
    "sync.connect": (input: StorageInput) => on().sync.connectStorage(input),
    "sync.secrets": (_: undefined) => on().sync.secrets.isOn(),
    "sync.setSecrets": (input: { on: boolean }) => on().sync.secrets.setOn(input.on),
    "sync.probe": (_: undefined) => on().sync.probe(),
    "sync.setUp": (input: {
      name: string;
      passphrase?: string | null;
      kind?: DeviceKind;
      isInBackground?: boolean;
    }) => on().sync.setUp(input),
    "sync.join": async (input: {
      name: string;
      passphrase?: string | null;
      kind?: DeviceKind;
      isInBackground?: boolean;
    }) => {
      // A wrong passphrase must not cost a safety copy and a restart.
      await on().sync.checkJoin(input);
      await keepSafetyCopy();
      return on().sync.join(input);
    },
    "sync.rejoin": (input: { passphrase?: string | null }) => on().sync.rejoin(input),
    "sync.changePassphrase": (input: { current: string; next: string }) =>
      on().sync.changePassphrase(input),
    "sync.resetPassphrase": (input: { next: string }) => on().sync.resetPassphrase(input),
    "sync.removePassphrase": (_: undefined) => on().sync.removePassphrase(),
    "sync.hasPassphrase": (_: undefined) => on().sync.hasPassphrase(),
    "sync.checkPassphrase": (input: { passphrase: string }) => on().sync.checkPassphrase(input),
    "sync.listen": (input: { on: boolean }) => on().sync.listenForDevices(input.on),
    "sync.duplicates": (_: undefined) => on().sync.duplicates(),
    "sync.name": (_: undefined) => on().sync.name(),
    "sync.kind": (_: undefined) => on().sync.kind(),
    "sync.leave": (input: { deleteCopy?: boolean } | undefined) => on().sync.leave(input),
    "sync.facts": (_: undefined) => on().sync.facts(),
    "sync.devices": (_: undefined) => on().sync.devices(),
    "sync.now": (input: { isAsked?: boolean; isBack?: boolean } | undefined) =>
      on().sync.now(input?.isAsked ?? true, input?.isBack),
    "sync.conflicts": (_: undefined) => on().sync.conflicts(),
    "sync.answer": (input: { item: string; choice: Choice; revision: string }) =>
      on().sync.answer(input),
    "sync.removeDevice": (input: { deviceId: string }) => on().sync.removeDevice(input.deviceId),
    "safetyCopies.list": (_: undefined) => platform.db.listSafetyCopies(),
    "safetyCopies.restore": async (input: { id: string }): Promise<StartResult> => {
      await close();
      try {
        await platform.db.restoreSafetyCopy(input.id);
        // An older copy would reuse change numbers, so sync is off until the user joins again.
        await forgetSync(platform);
      } catch (error) {
        await start();
        throw error;
      }
      return start();
    },
    "safetyCopies.delete": (input: { id: string }) => platform.db.deleteSafetyCopy(input.id),
  };

  const engine: EngineFor<typeof requests> = {
    async request(name, ...[input]) {
      try {
        return (await (requests[name] as (input: unknown) => unknown)(input)) as never;
      } catch (error) {
        throw toEngineError(error);
      }
    },
    on: (event, listener) => events.on(event, listener),
  };
  return engine;
}

type Handlers = Record<string, (input: never) => unknown>;
export interface EngineFor<R extends Handlers> {
  /** Either finishes completely or changes nothing, and fails with an `EngineError`. */
  request<K extends keyof R>(
    name: K,
    ...input: undefined extends Parameters<R[K]>[0] ? [Parameters<R[K]>[0]?] : [Parameters<R[K]>[0]]
  ): Promise<Awaited<ReturnType<R[K]>>>;
  on<K extends keyof EngineEvents>(event: K, listener: (data: EngineEvents[K]) => void): () => void;
}

export type Engine = ReturnType<typeof createEngine>;
/** Every request by name, with what it takes and gives back. */
export type EngineRequests = Engine extends EngineFor<infer R> ? R : never;
export type ConnectionWithKey = Connection & { hasKey: boolean; can: Ability[] };

const MODEL_COLUMNS = new Set([
  "contextWindow",
  "memoryLimit",
  "inputPrice",
  "outputPrice",
  "generationJson",
]);

function checkAddress(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch (cause) {
    throw new EngineError("INVALID", "That address isn't complete", { cause });
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new EngineError("INVALID", "Use a plain web address, without a name, password or query");
  }
  return url.href.replace(/\/$/, "");
}
