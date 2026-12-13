import type { PlatformBridge } from "@thelazyinn/platform";
import {
  type AddonDefinition,
  type Disposable,
  InnSdkError,
  type LazyInnAPI,
  SDK_API_VERSION,
} from "@thelazyinn/sdk";
import { validatePresetV1 } from "./presets/schema.js";

export * from "./addons/bundled.js";
export * from "./backup/backup.js";
export * from "./cards/base64.js";
export * from "./cards/card.js";
export * from "./cards/png.js";
export * from "./db/store.js";
export * from "./ids.js";
export * from "./library/characters.js";
export * from "./presets/assembler.js";
export * from "./presets/defaults.js";
export * from "./presets/schema.js";
export * from "./stories/chats.js";
export * from "./stories/export.js";
export * from "./stories/tree.js";

export type InnEngineOptions = {
  platform: PlatformBridge;
  addons?: AddonDefinition[];
};

export type InnEngine = {
  readonly sdkVersion: typeof SDK_API_VERSION;
  readonly loadedAddonIds: readonly string[];
  init(): Promise<void>;
};

function notInitialized(surface: string): never {
  throw new InnSdkError(
    "INTERNAL_ERROR",
    `${surface} is not yet initialized in bootstrap engine (scheduled for Phase 1.3 Extension Host).`,
  );
}

function createBootstrapAddonAPI(addonId: string): LazyInnAPI {
  const noopDispose: Disposable = () => {};

  return {
    sdkVersion: SDK_API_VERSION,
    addonId,
    registerSlotProvider: () => notInitialized("registerSlotProvider"),
    registerTool: () => notInitialized("registerTool"),
    registerPreTurnHook: () => notInitialized("registerPreTurnHook"),
    registerPostTurnHook: () => notInitialized("registerPostTurnHook"),
    registerPromptInjector: () => notInitialized("registerPromptInjector"),
    registerSlashCommand: () => notInitialized("registerSlashCommand"),
    registerSlotComponent: () => notInitialized("registerSlotComponent"),
    registerToolRenderer: () => notInitialized("registerToolRenderer"),
    ai: {
      runSideAgent: () => notInitialized("inn.ai.runSideAgent"),
      isAvailable: async () => false,
    },
    state: {
      kv: {
        get: () => notInitialized("inn.state.kv.get"),
        set: () => notInitialized("inn.state.kv.set"),
        delete: () => notInitialized("inn.state.kv.delete"),
        keys: () => notInitialized("inn.state.kv.keys"),
      },
      local: {
        get: () => notInitialized("inn.state.local.get"),
        set: () => notInitialized("inn.state.local.set"),
        delete: () => notInitialized("inn.state.local.delete"),
        keys: () => notInitialized("inn.state.local.keys"),
      },
      node: {
        get: () => notInitialized("inn.state.node.get"),
        set: () => notInitialized("inn.state.node.set"),
        clear: () => notInitialized("inn.state.node.clear"),
        subscribe: () => noopDispose,
      },
    },
    secrets: {
      set: () => notInitialized("inn.secrets.set"),
      has: () => notInitialized("inn.secrets.has"),
      delete: () => notInitialized("inn.secrets.delete"),
      listKeys: () => notInitialized("inn.secrets.listKeys"),
      get: () => notInitialized("inn.secrets.get"),
    },
    net: {
      fetch: () => notInitialized("inn.net.fetch"),
    },
    presets: {
      validate: (raw) => validatePresetV1(raw),
      list: () => notInitialized("inn.presets.list"),
      get: () => notInitialized("inn.presets.get"),
      save: () => notInitialized("inn.presets.save"),
      delete: () => notInitialized("inn.presets.delete"),
    },
    lorebooks: {
      listForChat: () => notInitialized("inn.lorebooks.listForChat"),
      listAll: () => notInitialized("inn.lorebooks.listAll"),
      get: () => notInitialized("inn.lorebooks.get"),
      save: () => notInitialized("inn.lorebooks.save"),
      delete: () => notInitialized("inn.lorebooks.delete"),
      setChatAttachments: () => notInitialized("inn.lorebooks.setChatAttachments"),
    },
    chats: {
      getActiveChatId: () => null,
      getSnapshot: () => notInitialized("inn.chats.getSnapshot"),
      getCharacter: () => notInitialized("inn.chats.getCharacter"),
      getPersona: () => notInitialized("inn.chats.getPersona"),
      sendMessage: () => notInitialized("inn.chats.sendMessage"),
      triggerTurn: () => notInitialized("inn.chats.triggerTurn"),
    },
    assets: {
      getUrl: () => notInitialized("inn.assets.getUrl"),
    },
    ui: {
      toast: () => {},
      openDrawer: () => notInitialized("inn.ui.openDrawer"),
      closeDrawer: () => notInitialized("inn.ui.closeDrawer"),
      getTheme: () => ({ paletteId: "hearth", mode: "dark" }),
    },
    events: {
      on: () => noopDispose,
    },
  };
}

/** Creates the Core engine instance (Phase 1.1 bootstrap host + real preset validation). */
export function createInnEngine(options: InnEngineOptions): InnEngine {
  const loadedAddonIds: string[] = [];

  return {
    sdkVersion: SDK_API_VERSION,
    get loadedAddonIds() {
      return loadedAddonIds;
    },
    async init() {
      void options.platform;
      for (const addon of options.addons ?? []) {
        if (loadedAddonIds.includes(addon.manifest.id)) {
          throw new InnSdkError(
            "CONFLICT",
            `Duplicate addon ID "${addon.manifest.id}" registered in engine.`,
          );
        }
        const api = createBootstrapAddonAPI(addon.manifest.id);
        await addon.register(api);
        loadedAddonIds.push(addon.manifest.id);
      }
    },
  };
}
