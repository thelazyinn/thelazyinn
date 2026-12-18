/** Where the app meets knapsync. */
import type { DatabaseBridge, PlatformBridge } from "@thelazyinn/platform";
import {
  type Choice,
  createSync,
  type Database,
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
import { type Conflict, describeConflicts } from "./conflicts.js";
import { FILE_TABLE, syncKinds } from "./kinds.js";
import {
  buildStorage,
  connectStorage,
  type DriveEndpoints,
  forgetStorage,
  type SavedStorage,
  STORAGE_SECRET,
  type StorageInput,
  savedStorage,
  saveStorage,
} from "./storage.js";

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
  /**
   * `code`: the saved keys were reset, so the sync code has to be typed again. `storage`: where to
   * sync to has to be entered again.
   */
  reason?: Status["reason"] | "code" | "storage";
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
  /** Used instead of what the user entered, in tests. */
  storage?: SyncStorage;
  /** The address of the relay a new sync code carries. Without one there is no relay. */
  relay?: string;
  /** Optional overrides for Google Drive's sign-in helper and API base (used in dev and tests). */
  drive?: DriveEndpoints;
};

export class AppSync {
  private readonly sync: Sync;
  private isConnected = false;
  private remembering: Promise<unknown> = Promise.resolve();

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
      onStatus: (status) => {
        options.events.emit("sync", status);
        // One at a time. Losing it only costs one more refused sign-in at the next start.
        this.remembering = this.remembering
          .then(() => this.remember(status))
          .catch(() => undefined);
      },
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

  /** A refused password is remembered, so that starting the app doesn't try it again. */
  private async remember({ state, reason }: Status): Promise<void> {
    if (state !== "ready" && reason !== "denied") return;
    const saved = await savedStorage(this.options.store);
    const isRefused = reason === "denied";
    if (saved && (saved.isRefused ?? false) !== isRefused) {
      await saveStorage(this.options.store, { ...saved, isRefused });
    }
  }

  /** Connects when everything needed is there. Returns why not, otherwise. */
  private async connect(isAsked = false): Promise<"ready" | SyncState> {
    const { platform, store } = this.options;
    const not = (state: SyncState["state"], reason?: SyncState["reason"]): SyncState => ({
      state,
      ...(reason && { reason }),
      isWaiting: false,
      savedAt: null,
    });
    if (!(await this.sync.isSetUp())) return not("off");
    const code = await platform.sync.status();
    if (code === "locked") return not("waiting");
    if (code === "none") return not("paused", "code");
    if (!this.isConnected) {
      let { storage } = this.options;
      if (!storage) {
        const saved = await savedStorage(store);
        if (!saved) return not("paused", "storage");
        if (saved.kind !== "addon" && !(await platform.vault.hasSecret(STORAGE_SECRET))) {
          return not("paused", "storage");
        }
        if (saved.isRefused && !isAsked) return not("paused", "denied");
        if (
          saved.kind === "addon" &&
          !this.options.addons.getSyncStorage(saved.addonId, saved.providerId)
        ) {
          return not("paused", "storage");
        }
        storage = buildStorage(platform, saved, STORAGE_SECRET, this.options.drive, (a, p) =>
          this.options.addons.getSyncStorage(a, p),
        );
      }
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
    const state = await this.connect(true);
    if (state !== "ready") return state;
    const result = await this.sync.round({ save: true });
    await this.remembering;
    return result;
  }

  /** A story was opened, or the app came to the front. */
  look(): void {
    this.sync.changed();
  }

  async storage(): Promise<SavedStorage | null> {
    return (await savedStorage(this.options.store)) ?? null;
  }

  /** Sync storage backends currently offered by running addons. */
  providers() {
    return this.options.addons.listSyncStorages();
  }

  /** Relay address used for new sync codes (custom override or build default). */
  async relay(): Promise<{ address: string; isCustom: boolean; active: string }> {
    const [row] = await this.options.store.all<{ valueJson: string }>(
      "SELECT valueJson FROM device_settings WHERE key = 'syncRelay'",
    );
    const custom = row ? (JSON.parse(row.valueJson) as string) : "";
    const active =
      (await this.options.platform.sync.status()) === "ready"
        ? await this.options.platform.sync.relay()
        : "";
    return {
      address: custom || (this.options.relay ?? ""),
      isCustom: Boolean(custom),
      active,
    };
  }

  /** Saves or clears a custom relay address for new sync codes. */
  async setRelay(raw: string): Promise<{ address: string; isCustom: boolean; active: string }> {
    const address = raw
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/^wss?:\/\//i, "")
      .replace(/\/+$/, "");
    if (address && (/\s/.test(address) || !URL.canParse(`https://${address}`))) {
      throw new EngineError(
        "INVALID",
        "Enter a relay host such as relay.example.com, or leave it empty",
      );
    }
    await this.options.store.batch([
      address
        ? {
            sql: `INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('syncRelay', ?, ?)
                  ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
            params: [JSON.stringify(address), this.options.store.now()],
          }
        : { sql: "DELETE FROM device_settings WHERE key = 'syncRelay'" },
    ]);
    return this.relay();
  }

  /** Tries the details and keeps them, then carries on syncing with them. */
  async connectStorage(input: StorageInput): Promise<SyncState> {
    const { platform, store } = this.options;
    await connectStorage(platform, store, input, this.options.drive, (a, p) =>
      this.options.addons.getSyncStorage(a, p),
    );
    this.isConnected = false;
    this.sync.disconnect();
    return this.now();
  }

  async setUp(input: { name: string; code?: string }): Promise<SyncState> {
    const { platform, store } = this.options;
    if (!this.options.storage && !(await savedStorage(store))) {
      throw new EngineError("INVALID", "Choose where to sync first");
    }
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
    if (input.code === undefined) {
      const { address } = await this.relay();
      await platform.sync.create(address || undefined);
    } else await platform.sync.join(input.code);
    await this.sync.setUp(input.name);
    this.listen();
    return this.now();
  }

  code(): Promise<string> {
    return this.options.platform.sync.showCode();
  }

  /** `deleteCopy` also removes what is in storage. The data on every device stays. */
  async leave({ deleteCopy = false } = {}): Promise<void> {
    // Before anything is forgotten, or the code would stay behind.
    if ((await this.options.platform.sync.status()) === "locked") {
      throw new EngineError("VAULT_LOCKED", "Unlock saved keys with your passphrase first");
    }
    if (deleteCopy) await this.deleteCopy();
    this.isConnected = false;
    this.options.store.syncing = undefined;
    await this.sync.leave();
    await this.options.platform.sync.leave();
    await forgetStorage(this.options.platform, this.options.store);
  }

  private async deleteCopy(): Promise<void> {
    const { platform, store } = this.options;
    const saved = await savedStorage(store);
    const storage =
      this.options.storage ??
      (saved &&
        buildStorage(platform, saved, STORAGE_SECRET, this.options.drive, (a, p) =>
          this.options.addons.getSyncStorage(a, p),
        ));
    if (!storage) return;
    this.sync.disconnect();
    this.isConnected = false;
    const space = await platform.sync.space();
    for (const { path } of await storage.list(`${space}/`)) await storage.delete(path);
  }

  /** A new device stops waiting for another to send everything, and reads storage. */
  async fillFromStorage(): Promise<SyncState> {
    const state = await this.connect();
    return state === "ready" ? this.sync.fillFromStorage() : state;
  }

  devices() {
    return this.sync.devices();
  }

  /** What this device is called, when sync is set up. */
  name() {
    return this.sync.name();
  }

  /** What the user is asked: items changed on two devices. */
  async conflicts(): Promise<Conflict[]> {
    if ((await this.connect()) !== "ready") return [];
    const questions = (await this.sync.questions()).filter((question) => question.canAnswer);
    return describeConflicts(this.options.store, questions);
  }

  /**
   * Characters that are here twice, as the starter characters are on two devices that each made
   * their own. `removeId` is the one no story uses.
   */
  duplicates() {
    return this.options.store.all<{ name: string; keepId: string; removeId: string }>(
      `SELECT a.name, a.id AS keepId, b.id AS removeId FROM characters a
       JOIN characters b ON b.name = a.name AND b.cardJson = a.cardJson AND b.id <> a.id
       WHERE NOT EXISTS (SELECT 1 FROM chat_participants p WHERE p.characterId = b.id)
         AND (a.id < b.id OR EXISTS (SELECT 1 FROM chat_participants p WHERE p.characterId = a.id))
       GROUP BY a.name, a.cardJson`,
    );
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
    const relay = await this.options.platform.sync.relay();
    await this.sync.removeDevice(deviceId);
    this.isConnected = false;
    await this.options.platform.sync.create(relay);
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

  async close(): Promise<void> {
    this.isConnected = false;
    await this.sync.close();
    await this.remembering;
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
    if (items.length > 0) events.emit("arrived", { items });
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
