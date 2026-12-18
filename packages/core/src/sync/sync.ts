/** Where the app meets knapsync. */
import type { DatabaseBridge, PlatformBridge } from "@thelazyinn/platform";
import {
  type Choice,
  createSync,
  type Database,
  type Question,
  type Status,
  type Sync,
  type SyncStorage,
  uninstall,
} from "knapsync";
import type { Addons } from "../addons/host.js";
import type { Store } from "../db/store.js";
import { EngineError } from "../engine/errors.js";
import type { Changed, Events } from "../engine/events.js";
import { newId } from "../ids.js";
import { FILE_TABLE, syncKinds } from "./kinds.js";

/** Without a relay, how often to look for what other devices saved. */
const LOOK_EVERY = 45_000;

export const syncDatabase = (bridge: DatabaseBridge, db: "main" | "work" = "main"): Database => ({
  query: (sql, params) => bridge.query(db, sql, params),
  batch: (statements, options) => bridge.batch(db, statements, options),
});

/** Forgets everything sync kept, for a database that was brought back from an older copy. */
export async function forgetSync(platform: PlatformBridge): Promise<void> {
  await uninstall(syncDatabase(platform.db));
  if ((await platform.sync.status()) === "ready") await platform.sync.leave();
}

export type SyncState = Omit<Status, "state" | "reason"> & {
  /** `waiting` means the saved keys are locked, so nothing can be encrypted yet. */
  state: Status["state"] | "waiting";
  /** `code`: the saved keys were reset, so the sync code has to be typed again. */
  reason?: Status["reason"] | "code";
};

/** Which screens to refresh when items of a kind arrive. */
const TOPICS: Record<string, Changed[]> = {
  connection: ["connections"],
  folder: ["folders"],
  preset: ["presets"],
  presetDefaults: ["presets"],
  presetAddon: ["presets"],
  look: ["themes"],
  character: ["characters", "cast", "chats"],
  persona: ["personas", "cast", "chats"],
  lorebook: ["lorebooks"],
  link: ["lorebooks"],
  story: ["chats", "messages", "cast", "notes", "pictures"],
  text: ["savedTexts"],
  setting: ["settings"],
  prompt: ["settings"],
  model: ["models"],
  addon: ["addons"],
  addonValue: ["addons"],
  usage: ["usage"],
};

export type AppSyncOptions = {
  platform: PlatformBridge;
  store: Store;
  events: Events;
  addons: Addons;
  /** Where to sync to. Without it sync can't be set up. */
  storage?: SyncStorage;
};

export class AppSync {
  private readonly sync: Sync;
  private isConnected = false;

  constructor(private readonly options: AppSyncOptions) {
    const { platform, store } = options;
    this.sync = createSync({
      database: syncDatabase(platform.db),
      files: platform.files,
      kinds: syncKinds(() => newId(store.now())),
      fileTable: FILE_TABLE,
      now: () => store.now(),
      pollEvery: LOOK_EVERY,
      onChange: (items) => void this.arrived(items),
      onStatus: (status) => options.events.emit("sync", status),
    });
  }

  /** Starts noting changes again, if sync is set up. Call before the app writes anything. */
  async resume(): Promise<void> {
    if (!(await this.sync.isSetUp())) return;
    await this.sync.resume();
    this.listen();
  }

  private listen(): void {
    this.options.store.syncing = { onWrite: () => this.sync.changed() };
  }

  /** Connects when everything needed is there. Returns why not, otherwise. */
  private async connect(): Promise<"ready" | SyncState> {
    const { platform, storage } = this.options;
    const not = (state: SyncState["state"], reason?: SyncState["reason"]): SyncState => ({
      state,
      ...(reason && { reason }),
      isWaiting: false,
      savedAt: null,
    });
    if (!storage || !(await this.sync.isSetUp())) return not("off");
    const code = await platform.sync.status();
    if (code === "locked") return not("waiting");
    if (code === "none") return not("paused", "code");
    if (!this.isConnected) {
      this.sync.connect(storage, platform.sync);
      this.isConnected = true;
    }
    return "ready";
  }

  /** Looks for news without holding up the start of the app. */
  start(): void {
    void this.connect()
      .then((state) => {
        if (state === "ready") return this.sync.round();
        return undefined;
      })
      // The status says what went wrong.
      .catch(() => undefined);
  }

  async status(): Promise<SyncState> {
    const state = await this.connect();
    return state === "ready" ? this.sync.status() : state;
  }

  /** Saves and looks for news now. */
  async now(): Promise<SyncState> {
    const state = await this.connect();
    if (state !== "ready") return state;
    return this.sync.round({ save: true });
  }

  /** A story was opened, or the app came to the front. */
  look(): void {
    this.sync.changed();
  }

  async setUp(input: { name: string; code?: string }): Promise<SyncState> {
    const { platform, storage } = this.options;
    if (!storage) throw new EngineError("INVALID", "Choose where to sync first");
    if (input.code !== undefined && this.sync.status().reason === "moved") {
      // Still the same device and data, under the code the others moved to.
      await platform.sync.join(input.code);
      this.isConnected = false;
      return this.now();
    }
    if (await this.sync.isSetUp()) {
      const code = await platform.sync.status();
      if (code !== "none") throw new EngineError("INVALID", "Sync is already set up");
      // The code was lost with the saved keys, so this device starts over.
      this.isConnected = false;
      await this.sync.leave();
    }
    if (input.code === undefined) await platform.sync.create();
    else await platform.sync.join(input.code);
    await this.sync.setUp(input.name);
    this.listen();
    return this.now();
  }

  code(): Promise<string> {
    return this.options.platform.sync.showCode();
  }

  async leave(): Promise<void> {
    // Before anything is forgotten, or the code would stay behind.
    if ((await this.options.platform.sync.status()) === "locked") {
      throw new EngineError("VAULT_LOCKED", "Unlock saved keys with your passphrase first");
    }
    this.isConnected = false;
    this.options.store.syncing = undefined;
    await this.sync.leave();
    await this.options.platform.sync.leave();
  }

  devices() {
    return this.sync.devices();
  }

  /** What the user is asked: items changed on two devices. */
  async conflicts(): Promise<Question[]> {
    if ((await this.connect()) !== "ready") return [];
    return (await this.sync.questions()).filter((question) => question.canAnswer);
  }

  async answer(input: { item: string; choice: Choice; revision: string }): Promise<SyncState> {
    const state = await this.connect();
    if (state !== "ready") return state;
    return this.sync.answer(input.item, input.choice, input.revision);
  }

  /**
   * Stops listening to a device. Everything moves to a new code, which the other devices have to
   * be given; the removed one can't read what follows.
   */
  async removeDevice(deviceId: string): Promise<SyncState> {
    const state = await this.connect();
    if (state !== "ready") return state;
    await this.sync.removeDevice(deviceId);
    this.isConnected = false;
    await this.options.platform.sync.create();
    return this.now();
  }

  async allow(deviceId: string): Promise<SyncState> {
    const state = await this.connect();
    if (state !== "ready") return state;
    return this.sync.allow(deviceId);
  }

  neededFiles(): Promise<string[]> {
    return this.sync.neededFiles();
  }

  close(): Promise<void> {
    this.isConnected = false;
    return this.sync.close();
  }

  private async arrived(items: string[]): Promise<void> {
    const { events, addons } = this.options;
    const ids = new Map<Changed, Set<string>>();
    const addonIds = new Set<string>();
    let isAddonNews = false;
    for (const item of items) {
      const at = item.indexOf(":");
      const kind = item.slice(0, at);
      const id = item.slice(at + 1).split("/")[0] as string;
      for (const topic of TOPICS[kind] ?? []) {
        const found = ids.get(topic) ?? new Set<string>();
        ids.set(topic, found);
        found.add(id);
      }
      if (kind === "addon" || kind === "addonValue") addonIds.add(id);
      if (kind === "addon" || kind === "story") isAddonNews = true;
    }
    // Only files arrived: whatever shows a picture looks again.
    if (items.length === 0) ids.set("pictures", new Set());
    try {
      if (isAddonNews) await addons.arrived([...addonIds]);
    } catch (error) {
      events.emit("notice", {
        code: "syncAddons",
        details: { message: error instanceof Error ? error.message : String(error) },
      });
    }
    for (const [topic, found] of ids) events.changed(topic, ...found);
  }
}
