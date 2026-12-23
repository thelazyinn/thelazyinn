/** Where the app meets knapsync. */
import {
  type DatabaseBridge,
  fromBase64,
  type PlatformBridge,
  PlatformError,
  toBase64,
} from "@thelazyinn/platform";
import {
  type Choice,
  createSync,
  type Database,
  describeWrapped,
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
import { type DeviceKind, packDevice, unpackDevice } from "./device.js";
import { FILE_TABLE, syncKinds } from "./kinds.js";
import { SecretSync } from "./secrets.js";
import {
  buildStorage,
  connectStorage,
  type DriveEndpoints,
  driveAccount,
  forgetStorage,
  type SavedStorage,
  STORAGE_SECRET,
  type StorageConfig,
  type StorageInput,
  savedStorage,
  saveStorage,
  storageFailure,
} from "./storage.js";

/** Without a relay, how often to look for what other devices saved. */
const LOOK_EVERY = 45_000;

/** Where the sync code is kept in storage, so that another device can join. */
const JOIN_FILE = "join";
export const MIN_PASSPHRASE = 8;

export const syncDatabase = (bridge: DatabaseBridge, db: "main" | "work" = "main"): Database => ({
  query: (sql, params) => bridge.query(db, sql, params),
  batch: (statements, options) => bridge.batch(db, statements, options),
});

const JOIN_KEY = "syncJoin";
const REMOVED_KEY = "syncRemoved";
const ROTATION_KEY = "syncRotation";
const SETUP_NOTE_KEY = "syncSetupFile";

/** What this device noted about one sync, which means nothing to the next. */
const FORGET_NOTES = {
  sql: `DELETE FROM device_settings WHERE key IN ('${JOIN_KEY}', '${REMOVED_KEY}', '${ROTATION_KEY}')`,
};

/** Forgets everything sync kept, for a database that was brought back from an older copy. */
export async function forgetSync(platform: PlatformBridge): Promise<void> {
  await uninstall(syncDatabase(platform.db));
  await platform.db.batch("main", [
    { sql: "DELETE FROM settings WHERE key = 'syncSecrets'" },
    { sql: "DELETE FROM synced_secrets" },
    FORGET_NOTES,
  ]);
  if ((await platform.sync.status()) === "ready") await platform.sync.leave();
}

export type SyncState = Omit<Status, "state" | "reason"> & {
  /** `waiting` means the saved keys are locked, so nothing can be encrypted yet. */
  state: Status["state"] | "waiting";
  /**
   * `code`: the saved keys were reset, so this device has to join again. `storage`: where to sync
   * to has to be entered again. `removed`: another device turned sync off here.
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
  /** How slow a passphrase is made to guess. Lowered in tests. */
  passphraseRounds?: number;
  /** Lets connections to addresses on this device or network sync, as tests need. */
  isLocalSynced?: boolean;
  /** Asks a service for its models, once its key has arrived. */
  refreshModels(connectionId: string): Promise<unknown>;
};

const MOVED_ON = "The sync password was changed on another device. Enter the new one first.";
const NO_PASSWORD = "This sync no longer has a password. Add one first.";
const NO_SYNC = "There is no sync in this storage to join";

export type SyncFacts = { storage: StorageConfig["kind"]; devices: number; changesToday: number };

/**
 * A move to a new code that has been started: what it takes to finish after a restart. Without
 * `wrapped` the new code has no password. Version 0.3 moved everyone to remove a device.
 */
type Rotation = { deviceId?: string | null; wrapped?: string; isSharingKeys: boolean };

/**
 * What this device last saw of the file others join with. `wrapped` puts it back when it is gone,
 * and is left out for one without a password, since that would be the code itself. `space` says
 * which code it is about: after a crash this device may hold another one, and then it says nothing.
 */
type Kept = { isLocked: boolean; space: string; wrapped?: string };

async function fingerprint(bytes: Uint8Array): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);

export class AppSync {
  private readonly sync: Sync;
  readonly secrets: SecretSync;
  private isConnected = false;
  private remembering: Promise<unknown> = Promise.resolve();
  private remembered = "";
  private finishing: Promise<SyncState> | undefined;
  /** Whether the file others join with was compared with this device's sync since connecting. */
  private isJoinChecked = false;
  /** That file belongs to another sync than the one this device is in. */
  private isElsewhere = false;
  private following: Promise<void> | undefined;
  /** The lookup of the account signed in with. A new sign-in makes an earlier answer worthless. */
  private accountLookup: object | undefined;
  private built: { of: string; storage: SyncStorage } | undefined;
  private connecting: Promise<void> = Promise.resolve();

  constructor(private readonly options: AppSyncOptions) {
    const { platform, store } = options;
    this.secrets = new SecretSync({
      platform,
      store,
      events: options.events,
      refreshModels: options.refreshModels,
      isLocalSynced: options.isLocalSynced,
      codeKind: () => this.codeKind(),
    });
    this.sync = createSync({
      database: syncDatabase(platform.db),
      files: platform.files,
      kinds: syncKinds(() => newId(store.now()), { isLocalSynced: options.isLocalSynced }),
      fileTable: FILE_TABLE,
      now: () => store.now(),
      pollEvery: LOOK_EVERY,
      onChange: (items, replaced) => void this.arrived(items, replaced),
      onStatus: (status) => {
        options.events.emit("sync", status);
        if (status.reason === "moved" || status.reason === "removed") {
          // What went wrong is in the status, and the next look tries again.
          void this.follow(status.reason).catch(() => undefined);
        }
        // Progress alone doesn't change what there is to remember.
        const standing = `${status.state}/${status.reason ?? ""}`;
        if (standing === this.remembered) return;
        this.remembered = standing;
        // One at a time. Losing it only costs one more refused sign-in at the next start.
        this.remembering = this.remembering
          .then(() => this.remember(status))
          .catch(() => undefined);
      },
    });
  }

  /**
   * A connection is used but has no key here. Looks for it in sync now rather than fail: `here`
   * says it arrived. Otherwise says why not, or nothing when sync is not set up.
   */
  async keyHint(
    connectionId: string,
  ): Promise<"here" | "off" | "local" | "waiting" | "unreachable" | undefined> {
    if (!(await this.sync.isSetUp())) return undefined;
    if ((await this.secrets.whyMissing(connectionId)) === "local") return "local";
    // The switch itself may be on elsewhere and not yet here, so look before saying it is off.
    const state = await this.lookNow(false, false);
    if (state.state !== "ready" && state.state !== "loading") return "unreachable";
    await this.secrets.applyPending();
    if (await this.options.platform.vault.hasSecret(connectionId)) return "here";
    return this.secrets.whyMissing(connectionId);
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
    if (state !== "ready" && state !== "loading" && reason !== "denied") return;
    const saved = await savedStorage(this.options.store);
    const isRefused = reason === "denied";
    if (saved && (saved.isRefused ?? false) !== isRefused) {
      await saveStorage(this.options.store, { ...saved, isRefused });
    }
  }

  /**
   * Connects when everything needed is there. Returns why not, otherwise. One at a time: two
   * connecting at once would replace each other's connection in the middle of a round.
   */
  private connect(isAsked = false): Promise<"ready" | SyncState> {
    const run = this.connecting.then(() => this.connectOnce(isAsked));
    this.connecting = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** After any connecting that is under way, so it can't set the connection again afterwards. */
  private async disconnected(): Promise<void> {
    await this.connecting;
    this.isConnected = false;
    this.isJoinChecked = false;
  }

  private async connectOnce(isAsked: boolean): Promise<"ready" | SyncState> {
    const { platform, store } = this.options;
    const not = (state: SyncState["state"], reason?: SyncState["reason"]): SyncState => ({
      state,
      ...(reason && { reason }),
      isWaiting: false,
      savedAt: null,
    });
    if (!(await this.sync.isSetUp())) {
      return (await this.readNote<boolean>(REMOVED_KEY)) ? not("off", "removed") : not("off");
    }
    const code = await platform.sync.status();
    if (code === "locked") return not("waiting");
    if (code === "none") return not("paused", "code");
    if (this.isElsewhere) return not("paused", "moved");
    if (!this.isConnected) {
      if (!this.options.storage) {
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
      }
      const storage = await this.joinStorage();
      this.sync.connect(storage, platform.sync);
      this.isConnected = true;
    }
    return "ready";
  }

  /** Looks for news without holding up the start of the app. */
  start(): void {
    // The status says what went wrong.
    void this.now(false).catch(() => undefined);
  }

  async status(): Promise<SyncState> {
    const state = await this.connect();
    if (state !== "ready") return state;
    const status = this.sync.status();
    return (await this.sync.isFirstRound()) ? { ...status, isFirstRound: true } : status;
  }

  /**
   * Saves and looks for news now. `isAsked` is false for what the app does by itself, so that a
   * storage that refused the password isn't tried again until the user asks. `isBack` says that
   * the internet or the app is back, so nothing waits for its next turn.
   */
  async now(isAsked = true, isBack = false): Promise<SyncState> {
    if (isBack) this.sync.wake();
    if (await this.hasUnfinishedMove()) await this.finishMove();
    return this.lookNow(isAsked);
  }

  /** One round. With `withFiles` false it doesn't wait for pictures that are still on their way. */
  private async lookNow(isAsked: boolean, withFiles = true): Promise<SyncState> {
    const state = await this.connect(isAsked);
    if (state !== "ready") return state;
    // A password that was refused is tried once, by the round.
    const isRefused = (await savedStorage(this.options.store))?.isRefused === true;
    // Again when the user asks: two devices moving at once can replace each other's file.
    if ((isAsked || !this.isJoinChecked) && !isRefused) await this.checkJoinFile();
    if (!this.isElsewhere) {
      const result = await this.sync.round({ save: isAsked, files: withFiles });
      await this.remembering;
      if (result.reason !== "moved" && result.reason !== "removed") {
        if (result.state === "ready" || result.state === "loading") await this.noteAccount();
        return result;
      }
      await this.follow(result.reason);
    } else await this.follow("moved");
    return this.status();
  }

  /** Finds out once which Google account this is, so that a person can tell two of theirs apart. */
  private async noteAccount(): Promise<void> {
    const { platform, store, drive } = this.options;
    const saved = await savedStorage(store);
    if (saved?.kind !== "drive" || saved.account !== undefined || this.accountLookup) return;
    const mine = {};
    this.accountLookup = mine;
    const account = await driveAccount(platform, drive);
    const now = await savedStorage(store);
    if (!account || now?.kind !== "drive" || this.accountLookup !== mine) return;
    await saveStorage(store, { ...now, account });
    this.options.events.changed("settings");
  }

  /**
   * Compares the file others join with to this device's sync. One that is gone is put back, or
   * nobody could join any more. One of another sync means that the others are there.
   */
  private async checkJoinFile(): Promise<void> {
    // The file already holds the code this device is about to move to.
    if (await this.isMoving()) return;
    try {
      const storage = await this.joinStorage();
      const bytes = (await this.readJoin(storage)) ?? (await this.readJoin(storage));
      const kept = await this.readNote<Kept>(JOIN_KEY);
      if (!bytes) {
        if (kept && (await this.codeKind()) !== "unknown")
          await storage.write(JOIN_FILE, await this.fileOf(kept));
      } else if (await this.isOurs(bytes)) await this.keepJoin(bytes);
      else {
        this.isElsewhere = true;
        this.sync.disconnect();
        await this.disconnected();
        this.options.events.emit("sync", {
          ...this.sync.status(),
          state: "paused",
          reason: "moved",
        });
        return;
      }
      this.isJoinChecked = true;
    } catch {
      // A storage that doesn't answer is what the round reports. A file that can't be read, or was
      // cut short, says nothing.
    }
  }

  /** Whether a file in storage belongs to this device's sync, as far as can be told unopened. */
  private async isOurs(bytes: Uint8Array): Promise<boolean> {
    const { isLocked, space } = describeWrapped(bytes);
    if (!isLocked) return (await this.openJoin(bytes, null)).isOwn;
    // A code that lies open never gets a password.
    if ((await this.codeKind()) === "open") return false;
    // Files from version 0.3 don't say.
    return space === undefined || space === (await this.options.platform.sync.space());
  }

  private async fileOf(kept: Kept): Promise<Uint8Array> {
    return kept.wrapped ? fromBase64(kept.wrapped) : this.options.platform.sync.wrap(null);
  }

  /** Notes the file of the code this device holds, or is about to take. */
  private async keepJoin(bytes: Uint8Array): Promise<void> {
    const { isLocked, space = await this.options.platform.sync.space() } = describeWrapped(bytes);
    const kept: Kept = { isLocked, space, ...(isLocked && { wrapped: toBase64(bytes) }) };
    const before = await this.readNote<Kept>(JOIN_KEY);
    if (JSON.stringify(before) === JSON.stringify(kept)) return;
    await this.saveNote(JOIN_KEY, kept);
    // It may have been turned on while the password was being taken off.
    if (!isLocked && (await this.secrets.isOn())) await this.secrets.setOn(false);
    this.options.events.changed("settings");
  }

  /** Whether this sync has a password. Every sync made before version 0.4 has one. */
  async hasPassphrase(): Promise<boolean> {
    return (await this.codeKind()) !== "open";
  }

  /**
   * Whether the code this device holds is one that only a password opens. Unknown after a crash
   * between taking a code and noting it, until the file in storage was seen.
   */
  private async codeKind(): Promise<"locked" | "open" | "unknown"> {
    const kept = await this.readNote<Kept>(JOIN_KEY);
    if (!kept) return "locked";
    const { sync } = this.options.platform;
    const isOwn = (await sync.status()) === "ready" && kept.space === (await sync.space());
    if (!isOwn) return "unknown";
    return kept.isLocked ? "locked" : "open";
  }

  /** The others moved on, or this device was removed. Does what needs nobody's answer. */
  private async follow(reason: "moved" | "removed"): Promise<void> {
    // It is this device that is moving everyone. Not kept as `following`, because finishing the
    // move may itself find that there is something to follow.
    if (reason === "moved" && (await this.isMoving())) {
      await this.finishMove();
      return;
    }
    this.following ??= (
      reason === "removed" ? this.turnOff({ isRemoved: true }) : this.followMove()
    ).finally(() => {
      this.following = undefined;
    });
    await this.following;
  }

  private async followMove(): Promise<void> {
    if (!(await this.sync.isSetUp())) return;
    const bytes = await this.readJoin(await this.joinStorage());
    if (!bytes) return;
    // Without this, whoever runs the storage could swap a file that has a password for an open
    // one, and be sent everything under a code they know.
    if (describeWrapped(bytes).isLocked || (await this.codeKind()) !== "open") return;
    if ((await this.openJoin(bytes, null)).isOwn) return;
    await this.takeJoin(bytes, null);
    if ((await this.connect()) === "ready") await this.sync.round({ files: false });
  }

  /** Takes over the code in a file, and connects with it at the next look. */
  private async takeJoin(bytes: Uint8Array, passphrase: string | null): Promise<void> {
    const isOpen = !describeWrapped(bytes).isLocked;
    if (isOpen && (await this.secrets.isOn())) await this.secrets.setOn(false);
    await this.joinWith(bytes, passphrase);
    await this.keepJoin(bytes);
    this.isElsewhere = false;
    this.sync.disconnect();
    await this.disconnected();
  }

  private async readNote<T>(key: string): Promise<T | undefined> {
    const [row] = await this.options.store.all<{ valueJson: string }>(
      "SELECT valueJson FROM device_settings WHERE key = ?",
      [key],
    );
    return row ? (JSON.parse(row.valueJson) as T) : undefined;
  }

  private async saveNote(key: string, value: unknown): Promise<void> {
    const { store } = this.options;
    await store.batch([
      value === null
        ? { sql: "DELETE FROM device_settings WHERE key = ?", params: [key] }
        : {
            sql: `INSERT INTO device_settings (key, valueJson, updatedAt) VALUES (?, ?, ?)
                  ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
            params: [key, JSON.stringify(value), store.now()],
          },
    ]);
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
    const hasOverride = Boolean(row);
    const custom = row ? (JSON.parse(row.valueJson) as string) : "";
    const active =
      (await this.options.platform.sync.status()) === "ready"
        ? await this.options.platform.sync.relay()
        : "";
    return {
      address: hasOverride ? custom : (this.options.relay ?? ""),
      isCustom: hasOverride,
      active,
    };
  }

  /** Saves, clears (`""` for storage alone), or resets (`null`) the relay for new sync codes. */
  async setRelay(
    raw: string | null,
  ): Promise<{ address: string; isCustom: boolean; active: string }> {
    const defaultAddress = this.options.relay ?? "";
    const address =
      raw === null
        ? defaultAddress
        : raw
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
    const useDefault = raw === null || address === defaultAddress;
    await this.options.store.batch([
      useDefault
        ? { sql: "DELETE FROM device_settings WHERE key = 'syncRelay'" }
        : {
            sql: `INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('syncRelay', ?, ?)
                  ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
            params: [JSON.stringify(address), this.options.store.now()],
          },
    ]);
    return this.relay();
  }

  /** Tries the details and keeps them, then carries on syncing with them. */
  async connectStorage(input: StorageInput): Promise<SyncState> {
    const { platform, store } = this.options;
    // Kept, so that the new storage gets the file others join with.
    const keepOldJoin = async () => {
      this.accountLookup = undefined;
      if (!(await this.sync.isSetUp()) || (await this.readNote<Kept>(JOIN_KEY))) return;
      if ((await savedStorage(store))?.isRefused) return;
      const bytes = await this.readJoin(await this.joinStorage()).catch(() => undefined);
      if (bytes && (await this.isOurs(bytes).catch(() => false))) await this.keepJoin(bytes);
    };
    await connectStorage(
      platform,
      store,
      input,
      this.options.drive,
      (a, p) => this.options.addons.getSyncStorage(a, p),
      keepOldJoin,
    );
    await this.disconnected();
    this.sync.disconnect();
    this.built = undefined;
    this.accountLookup = undefined;
    this.isElsewhere = false;
    return this.now();
  }

  /** The numbers behind the daily report, which a person can turn off. Nothing says who or what. */
  async facts(): Promise<SyncFacts | null> {
    const { store } = this.options;
    const saved = await savedStorage(store);
    if (!saved || !(await this.sync.isSetUp())) return null;
    const others = (await this.sync.devices()).filter((device) => !device.isRemoved);
    return {
      storage: saved.kind,
      devices: others.length + 1,
      changesToday: await this.sync.changedSince(store.now() - 24 * 60 * 60 * 1000),
    };
  }

  /** Where this device reads and writes the file that holds the sync code. */
  private async joinStorage(): Promise<SyncStorage> {
    const { platform, store } = this.options;
    if (this.options.storage) return this.options.storage;
    const saved = await savedStorage(store);
    if (!saved) throw new EngineError("INVALID", "Choose where to sync first");
    // One for everything, because it remembers what it listed. An addon's own may have restarted.
    const of = JSON.stringify({ ...saved, isRefused: undefined, account: undefined });
    if (saved.kind !== "addon" && this.built?.of === of) return this.built.storage;
    const storage = buildStorage(platform, saved, STORAGE_SECRET, this.options.drive, (a, p) =>
      this.options.addons.getSyncStorage(a, p),
    );
    this.built = { of, storage };
    return storage;
  }

  private async readJoin(storage: SyncStorage): Promise<Uint8Array | undefined> {
    try {
      const found = await storage.read(JOIN_FILE);
      return found && found !== "same" ? found.bytes : undefined;
    } catch (error) {
      throw storageFailure(error);
    }
  }

  /** Whether the passphrase opens the file, and whether the code in it is this device's. */
  private async openJoin(
    bytes: Uint8Array,
    passphrase: string | null,
  ): Promise<{ isOwn: boolean }> {
    try {
      return await this.options.platform.sync.checkWrapped(bytes, passphrase);
    } catch (error) {
      if (!(error instanceof PlatformError) || error.code !== "WRONG_PASSPHRASE") throw error;
      throw new EngineError("WRONG_PASSPHRASE", error.message, { cause: error });
    }
  }

  /**
   * A password was typed for a file that now has none. Nobody agreed to that, and whoever runs the
   * storage could have swapped the file for one whose code they know.
   */
  private needAgreement(bytes: Uint8Array, passphrase: string | null): void {
    if (passphrase === null || describeWrapped(bytes).isLocked) return;
    throw new EngineError(
      "INVALID",
      "This sync no longer has a password. Look again, then decide.",
    );
  }

  private async joinWith(bytes: Uint8Array, passphrase: string | null): Promise<void> {
    try {
      await this.options.platform.sync.joinWrapped(bytes, passphrase);
    } catch (error) {
      if (!(error instanceof PlatformError) || error.code !== "WRONG_PASSPHRASE") throw error;
      throw new EngineError("WRONG_PASSPHRASE", error.message, { cause: error });
    }
  }

  private checkNewPassphrase(passphrase: string): void {
    if (passphrase.trim().length < MIN_PASSPHRASE) {
      throw new EngineError("INVALID", `Use at least ${MIN_PASSPHRASE} characters`);
    }
  }

  /** Puts the file others join with in storage. */
  private async writeJoin(storage: SyncStorage, passphrase: string | null): Promise<Uint8Array> {
    const bytes = await this.options.platform.sync.wrap(passphrase, this.options.passphraseRounds);
    try {
      await storage.write(JOIN_FILE, bytes);
    } catch (error) {
      throw storageFailure(error);
    }
    return bytes;
  }

  /** Whether this storage already holds a sync, and what to call it for the user. */
  async probe(): Promise<{ found: boolean; isLocked: boolean; location: string }> {
    const storage = await this.joinStorage();
    const saved = await savedStorage(this.options.store);
    const location = !saved
      ? "this storage"
      : saved.kind === "drive"
        ? "Google Drive"
        : saved.kind === "webdav"
          ? saved.url
          : saved.kind === "s3"
            ? `${saved.bucket} at ${saved.endpoint}`
            : saved.name;
    const bytes = await this.readJoin(storage);
    return {
      found: bytes !== undefined,
      isLocked: bytes !== undefined && describeWrapped(bytes).isLocked,
      location,
    };
  }

  /** Forgets what an earlier setup left, when its code was lost with the saved keys. */
  private async startOver(): Promise<void> {
    if (!(await this.sync.isSetUp())) return;
    const code = await this.options.platform.sync.status();
    if (code !== "none") throw new EngineError("INVALID", "Sync is already set up");
    await this.disconnected();
    await this.sync.leave();
  }

  /** The first device: makes the code and keeps it in storage, under a password if there is one. */
  async setUp(input: {
    name: string;
    passphrase?: string | null;
    kind?: DeviceKind;
    isInBackground?: boolean;
  }): Promise<SyncState> {
    const { platform } = this.options;
    const passphrase = input.passphrase ?? null;
    if (passphrase !== null) this.checkNewPassphrase(passphrase);
    const storage = await this.joinStorage();
    const existing = await this.readJoin(storage);
    if (existing) {
      // What an earlier try here wrote before the app was closed belongs to nobody yet.
      if (!(await this.isLeftBehind(existing))) {
        throw new EngineError(
          "INVALID",
          "There is already a sync in this storage. Join it instead.",
        );
      }
      await storage.delete(JOIN_FILE);
    }
    await this.startOver();
    const { address } = await this.relay();
    await platform.sync.create(address || undefined);
    let written: Uint8Array | undefined;
    try {
      written = await this.writeJoin(storage, passphrase);
      await this.saveNote(SETUP_NOTE_KEY, await fingerprint(written));
      // Two devices starting at once: whoever's file is there now is the sync. Listing first
      // makes a storage that can hold two files of one name show which one it keeps.
      await storage.list(`${await platform.sync.space()}/`);
      const now = await this.readJoin(storage);
      if (!now || !sameBytes(now, written)) {
        written = undefined;
        throw new EngineError(
          "INVALID",
          "Another device just started a sync in this storage. Join it instead.",
        );
      }
    } catch (error) {
      if (written) await this.dropJoin(storage, written);
      await this.saveNote(SETUP_NOTE_KEY, null);
      await platform.sync.leave();
      throw error;
    }
    await this.startNotes(written);
    await this.sync.setUp(packDevice(input.name, input.kind));
    await this.saveNote(SETUP_NOTE_KEY, null);
    this.listen();
    return this.firstRound(input.isInBackground);
  }

  private async startNotes(file: Uint8Array): Promise<void> {
    await this.options.store.batch([FORGET_NOTES]);
    await this.keepJoin(file);
    this.isElsewhere = false;
  }

  /** A file from a setup on this device that never finished. */
  private async isLeftBehind(bytes: Uint8Array): Promise<boolean> {
    if (await this.sync.isSetUp()) return false;
    const note = await this.readNote<string>(SETUP_NOTE_KEY);
    // Version 0.3 kept the whole file.
    return note !== undefined && (note === (await fingerprint(bytes)) || note === toBase64(bytes));
  }

  /** The first round after setting up or joining. In the background, the status shows how far it is. */
  private async firstRound(isInBackground = false): Promise<SyncState> {
    if (!isInBackground) return this.now();
    // A failed round is in the status, and the next start tries again.
    void this.now().catch(() => undefined);
    return this.status();
  }

  /** Removes the file this device wrote, when a failed setup would leave it behind. */
  private async dropJoin(storage: SyncStorage, written: Uint8Array): Promise<void> {
    try {
      const now = await this.readJoin(storage);
      if (now && sameBytes(now, written)) await storage.delete(JOIN_FILE);
    } catch {
      // The setup's own error is the one to report; a file left behind is repaired by changing the passphrase.
    }
  }

  /** Whether a device can join with this passphrase, before anything on this device is touched. */
  async checkJoin(input: { passphrase?: string | null }): Promise<void> {
    const bytes = await this.readJoin(await this.joinStorage());
    if (!bytes) throw new EngineError("INVALID", NO_SYNC);
    this.needAgreement(bytes, input.passphrase ?? null);
    await this.openJoin(bytes, input.passphrase ?? null);
  }

  /** A new device: takes the code from storage. */
  async join(input: {
    name: string;
    passphrase?: string | null;
    kind?: DeviceKind;
    isInBackground?: boolean;
  }): Promise<SyncState> {
    const storage = await this.joinStorage();
    const bytes = await this.readJoin(storage);
    if (!bytes) throw new EngineError("INVALID", NO_SYNC);
    const passphrase = input.passphrase ?? null;
    this.needAgreement(bytes, passphrase);
    await this.openJoin(bytes, passphrase);
    await this.startOver();
    await this.joinWith(bytes, passphrase);
    await this.startNotes(bytes);
    await this.sync.setUp(packDevice(input.name, input.kind), { isJoining: true });
    this.listen();
    return this.firstRound(input.isInBackground);
  }

  /**
   * This device is still the same one, but the others moved to a new code. `null` agrees to one
   * without a password.
   */
  async rejoin(input: { passphrase?: string | null }): Promise<SyncState> {
    const state = await this.now();
    if (state.reason !== "moved") return state;
    const passphrase = input.passphrase ?? null;
    const bytes = await this.readJoin(await this.joinStorage());
    if (!bytes) throw new EngineError("INVALID", NO_SYNC);
    this.needAgreement(bytes, passphrase);
    if ((await this.openJoin(bytes, passphrase)).isOwn) {
      throw new EngineError(
        "INVALID",
        "The other device is still changing the password. Try again in a minute.",
      );
    }
    await this.takeJoin(bytes, passphrase);
    const joined = await this.now();
    // Keys saved here while the others had moved on are sealed under the code that was left.
    if (await this.secrets.isOn()) await this.secrets.sealUnreadable();
    return joined;
  }

  /**
   * Locks the code in storage again under a new passphrase. The code stays, so the other devices
   * carry on without noticing. Also repairs a file left behind.
   */
  async changePassphrase(input: { current: string; next: string }): Promise<void> {
    this.checkNewPassphrase(input.next);
    const storage = await this.joinStorage();
    const bytes = await this.readJoin(storage);
    if (!bytes) throw new EngineError("INVALID", "There is no sync in this storage");
    const { isOwn } = await this.openJoin(bytes, input.current);
    if (!isOwn) {
      throw new EngineError("INVALID", MOVED_ON);
    }
    if (!describeWrapped(bytes).isLocked) {
      // Its code lay open in storage, so a password needs a new code.
      await this.keepJoin(bytes);
      throw new EngineError("INVALID", NO_PASSWORD);
    }
    await this.keepJoin(await this.writeJoin(storage, input.next));
  }

  /**
   * Adds a password, or sets a new one when it is lost: everything moves to a new code, and every
   * other device has to type the password once.
   */
  async resetPassphrase(input: { next: string }): Promise<SyncState> {
    this.checkNewPassphrase(input.next);
    this.needPictures(await this.needReady());
    return this.move(input.next);
  }

  /**
   * Takes the password off, which also moves everything to a new code. A code that was locked is
   * never shown openly, so nothing that was sealed under it can be read later, whatever another
   * device was doing at that moment.
   */
  async removePassphrase(): Promise<SyncState> {
    this.needPictures(await this.needReady());
    if (!(await this.hasPassphrase())) return this.status();
    return this.move(null);
  }

  /** Whether this is the passphrase of the sync in storage. */
  async checkPassphrase(input: { passphrase: string }): Promise<boolean> {
    const storage = await this.joinStorage();
    const bytes = await this.readJoin(storage);
    if (!bytes) return false;
    try {
      await this.openJoin(bytes, input.passphrase);
      return true;
    } catch (error) {
      if (error instanceof EngineError && error.code === "WRONG_PASSPHRASE") return false;
      throw error;
    }
  }

  /** Stays in the relay room, so a device that is being added is heard at once. */
  async listenForDevices(isOn: boolean): Promise<void> {
    if (!isOn) return this.sync.listen(false);
    if ((await this.connect()) !== "ready") return;
    // The screen that listens also shows whether there is a password.
    await this.checkJoinFile();
    if (!this.isElsewhere) this.sync.listen(true);
  }

  /** `deleteCopy` also removes what is in storage. The data on every device stays. */
  async leave({ deleteCopy = false } = {}): Promise<void> {
    // Before anything is forgotten, or the code would stay behind.
    if ((await this.options.platform.sync.status()) === "locked") {
      throw new EngineError("VAULT_LOCKED", "Unlock saved keys with your passphrase first");
    }
    if (deleteCopy) await this.deleteCopy();
    await this.turnOff();
  }

  private async turnOff({ isRemoved = false } = {}): Promise<void> {
    if (isRemoved && !(await this.sync.isSetUp())) return;
    await this.disconnected();
    this.options.store.syncing = undefined;
    await this.sync.leave();
    this.isElsewhere = false;
    await this.options.store.batch([
      FORGET_NOTES,
      // Sharing keys is a setting of the sync that is being left.
      { sql: "DELETE FROM settings WHERE key = 'syncSecrets'" },
      { sql: "DELETE FROM synced_secrets" },
    ]);
    await this.options.platform.sync.leave();
    await forgetStorage(this.options.platform, this.options.store);
    this.built = undefined;
    if (isRemoved) {
      await this.saveNote(REMOVED_KEY, true);
      this.options.events.emit("sync", { ...this.sync.status(), reason: "removed" });
    }
    this.options.events.changed("settings");
  }

  private async deleteCopy(): Promise<void> {
    const { platform, store } = this.options;
    if (!this.options.storage && !(await savedStorage(store))) return;
    const storage = await this.joinStorage();
    // A device the others moved on from holds an old code, and the file now belongs to them.
    const { reason } = await this.now();
    if (reason === "removed") return;
    if (reason !== "moved" && (await this.sync.devices()).some((device) => !device.isRemoved)) {
      throw new EngineError(
        "INVALID",
        "Other devices still sync with this copy. Remove them first, or keep the copy.",
      );
    }
    const isCurrent = reason !== "moved";
    this.sync.disconnect();
    await this.disconnected();
    const space = await platform.sync.space();
    for (const { path } of await storage.list(`${space}/`)) await storage.delete(path);
    if (isCurrent) await storage.delete(JOIN_FILE);
  }

  async devices() {
    return (await this.sync.devices()).map((device) => ({
      ...device,
      ...unpackDevice(device.name),
    }));
  }

  /** What this device is called, when sync is set up. */
  async name() {
    const raw = await this.sync.name();
    return raw === null ? null : unpackDevice(raw).name;
  }

  /** What kind of device this is, as it told the others. */
  async kind() {
    const raw = await this.sync.name();
    return raw === null ? null : (unpackDevice(raw).kind ?? null);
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

  /** Turns sync off on another device. What it wrote stays, and nobody has to do anything. */
  async removeDevice(deviceId: string): Promise<SyncState> {
    await this.needReady();
    return this.sync.removeDevice(deviceId);
  }

  /** Looks, and says plainly when sync can't be used now, or the others have moved on. */
  private async needReady(): Promise<SyncState> {
    if (await this.hasUnfinishedMove()) await this.finishMove();
    const state = await this.lookNow(true, false);
    if (state.reason === "moved") throw new EngineError("INVALID", MOVED_ON);
    // Pictures that are still on their way don't matter here.
    if (state.state !== "ready" && state.state !== "loading") {
      throw new EngineError(
        "INVALID",
        "Sync isn't working right now. Look at its status under Settings, Sync, then try again.",
      );
    }
    return state;
  }

  /** Moving empties the old place, which may hold the only copy of what hasn't arrived here yet. */
  private needPictures({ state }: SyncState): void {
    if (state !== "loading") return;
    throw new EngineError(
      "INVALID",
      "Pictures are still arriving on this device. Try again when they are all here.",
    );
  }

  /** Moves everything to a new code, under a password or without one. */
  private async move(passphrase: string | null): Promise<SyncState> {
    if (passphrase === null && (await this.secrets.isOn())) await this.secrets.setOn(false);
    const isSharingKeys = await this.secrets.isOn();
    if (isSharingKeys) {
      // Keys are sealed under the code, so they are sealed again under the new one.
      if ((await this.options.platform.vault.status()) === "locked") {
        throw new EngineError("VAULT_LOCKED", "Unlock your saved keys first");
      }
      await this.secrets.applyPending();
    }
    const { platform } = this.options;
    const wrapped = await platform.sync.stageRotation(
      passphrase,
      await platform.sync.relay(),
      this.options.passphraseRounds,
    );
    // Written down before anything changes, so closing the app halfway is finished at the next start.
    const rotation: Rotation = {
      isSharingKeys,
      ...(passphrase !== null && { wrapped: toBase64(wrapped) }),
    };
    await this.saveNote(ROTATION_KEY, rotation);
    const state = await this.finishMove();
    // Another device was first, so what the user asked for here didn't happen.
    if (state.reason === "moved") throw new EngineError("INVALID", MOVED_ON);
    return state;
  }

  /** Whether a move to a new code was started and not finished, as when the app was closed. */
  async hasUnfinishedMove(): Promise<boolean> {
    return (await this.readNote(ROTATION_KEY)) !== undefined;
  }

  /** The same, before this device took over the new code itself. */
  private async isMoving(): Promise<boolean> {
    return (await this.hasUnfinishedMove()) && this.options.platform.sync.hasRotation();
  }

  private finishMove(): Promise<SyncState> {
    this.finishing ??= this.finishMoveOnce().finally(() => {
      this.finishing = undefined;
    });
    return this.finishing;
  }

  /** Each step can be run again, so this carries on from wherever a move stopped. */
  private async finishMoveOnce(): Promise<SyncState> {
    const { platform } = this.options;
    const rotation = await this.readNote<Rotation>(ROTATION_KEY);
    if (!rotation) return this.status();
    if (await platform.sync.hasRotation()) {
      const state = await this.connect(true);
      if (state !== "ready") return state;
      const storage = await this.joinStorage();
      const file = rotation.wrapped
        ? fromBase64(rotation.wrapped)
        : await platform.sync.wrapStaged();
      const found = await this.readJoin(storage);
      if (found && !sameBytes(found, file) && !(await this.isOurs(found))) {
        // Another device moved everyone on while this one was away. Its code counts.
        await platform.sync.cancelRotation();
        await this.saveNote(ROTATION_KEY, null);
        return this.lookNow(true, false);
      }
      try {
        // First, because the others look for it as soon as they see that the old place is left.
        await storage.write(JOIN_FILE, file);
      } catch (error) {
        throw storageFailure(error);
      }
      // Nothing may connect between the two, or it would fill the old place again.
      const moving = this.connecting.then(async () => {
        await this.sync.moveOn();
        this.isConnected = false;
        this.isJoinChecked = false;
        await platform.sync.commitRotation();
        await this.keepJoin(file);
      });
      this.connecting = moving.catch(() => undefined);
      await moving;
    } else if (rotation.wrapped) {
      // The app was closed right after the new code was taken, before it was noted.
      const file = fromBase64(rotation.wrapped);
      if (await this.isOurs(file)) await this.keepJoin(file);
    }
    // It may have been turned on since the move began.
    if (rotation.isSharingKeys || (await this.secrets.isOn())) await this.secrets.sealAgain();
    const moved = await this.lookNow(true, false);
    if (rotation.deviceId) await this.sync.removeDevice(rotation.deviceId);
    await this.saveNote(ROTATION_KEY, null);
    return moved;
  }

  neededFiles(): Promise<string[]> {
    return this.sync.neededFiles();
  }

  async close(): Promise<void> {
    await this.disconnected();
    await this.sync.close();
    await this.following?.catch(() => undefined);
    await this.remembering;
  }

  private async arrived(items: string[], replaced: string[] = []): Promise<void> {
    const { events, addons } = this.options;
    const ids = new Map<Changed, Set<string>>();
    const addonIds = new Set<string>();
    let isAddonNews = false;
    let isSecretNews = false;
    for (const item of items) {
      const at = item.indexOf(":");
      const kind = item.slice(0, at);
      const id = item.slice(at + 1).split("/")[0] as string;
      for (const topic of TOPICS[kind] ?? []) {
        const found = ids.get(topic) ?? new Set<string>();
        ids.set(topic, found);
        found.add(id);
      }
      if (kind === "secret" || kind === "connection" || item === "setting:syncSecrets") {
        isSecretNews = true;
      }
      if (kind === "addon" || kind === "addonValue") addonIds.add(id);
      if (kind === "addon" || kind === "story") isAddonNews = true;
    }
    if (items.length > 0) events.emit("arrived", { items });
    if (replaced.length > 0) {
      events.emit("notice", { code: "syncReplaced", details: { count: String(replaced.length) } });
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
    try {
      if (isSecretNews && (await this.secrets.isOn())) {
        await this.secrets.publishMissing();
        await this.secrets.applyPending();
        for (const id of ids.get("connections") ?? []) await this.secrets.fetchModels(id);
      }
    } catch (error) {
      events.emit("notice", {
        code: "syncSecrets",
        details: { message: error instanceof Error ? error.message : String(error) },
      });
    }
    for (const [topic, found] of ids) events.changed(topic, ...found);
  }
}
