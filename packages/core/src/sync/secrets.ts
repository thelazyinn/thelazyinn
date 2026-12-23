/**
 * API keys and addon secrets that travel between devices when the user turns that on. Each one is
 * sealed in the device layer and arrives as sealed text in `synced_secrets`, so a desktop key never
 * reaches the page and the database never holds one in the clear.
 */
import { type PlatformBridge, PlatformError, type SyncedSecretKind } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import { EngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import { LOCAL_ADDRESS } from "./kinds.js";

const SETTING = "syncSecrets";

type Row = {
  ownerKind: SyncedSecretKind;
  ownerId: string;
  name: string;
  sealed: string;
  updatedAt: number;
};

export type SecretSyncOptions = {
  platform: PlatformBridge;
  store: Store;
  events: Events;
  /** Asks a service for its models, once its key has arrived. */
  refreshModels(connectionId: string): Promise<unknown>;
  /** Lets connections to addresses on this device or network travel too, as tests need. */
  isLocalSynced?: boolean;
  /**
   * Whether the sync has a password. Without one, whoever runs the storage could open the keys.
   * `unknown` while a new code is being taken.
   */
  codeKind(): Promise<"locked" | "open" | "unknown">;
};

/** A connection has one key, so its row has no name. */
const nameOf = (kind: SyncedSecretKind, name: string) => (kind === "connection" ? "" : name);

export class SecretSync {
  private applying: Promise<void> = Promise.resolve();

  constructor(private readonly options: SecretSyncOptions) {}

  async isOn(): Promise<boolean> {
    const [row] = await this.options.store.all<{ valueJson: string }>(
      "SELECT valueJson FROM settings WHERE key = ?",
      [SETTING],
    );
    return row?.valueJson === "true";
  }

  /** Turns it on or off for every device. Turning it off removes the sealed copies from storage. */
  async setOn(isOn: boolean): Promise<void> {
    const { platform, store, events } = this.options;
    const noPassword = () =>
      new EngineError("INVALID", "Add a sync password first, so only you can read your keys");
    if (isOn) {
      if ((await platform.sync.status()) !== "ready") {
        throw new EngineError("INVALID", "Set up sync first");
      }
      if ((await this.options.codeKind()) !== "locked") throw noPassword();
      // Fails here, before anything changes, when the saved keys are locked.
      await this.publishMissing();
    }
    await store.batch([
      {
        sql: `INSERT INTO settings (key, valueJson, updatedAt) VALUES (?, ?, ?)
              ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
        params: [SETTING, JSON.stringify(isOn), store.now()],
      },
      ...(isOn ? [] : [{ sql: "DELETE FROM synced_secrets" }]),
    ]);
    events.changed("settings");
    if (!isOn) return;
    // The password may have been taken off or changed while the keys were sealed. A move that isn't
    // done yet sees that this is on, and does the same itself.
    if ((await this.options.codeKind()) === "open") {
      await this.setOn(false);
      throw noPassword();
    }
    await this.sealUnreadable();
  }

  /** Seals a key or secret that was just saved, so the other devices get it. */
  async publish(kind: SyncedSecretKind, id: string, name = ""): Promise<void> {
    if (!(await this.isOn()) || !(await this.isTravelling(kind, id))) return;
    // Without a code on this device there is nothing to seal under, and saving the key must not fail.
    if ((await this.options.platform.sync.status()) !== "ready") return;
    await this.seal(kind, id, nameOf(kind, name));
  }

  /** An addon saved or removed a secret. One for no addon is dropped. */
  async changed(addonId: string, name: string | null): Promise<void> {
    if (name === null) await this.withdraw("addon", addonId);
    else if (
      !(await this.options.platform.addonSecrets.list(addonId)).some((s) => s.name === name)
    ) {
      await this.withdraw("addon", addonId, name);
    } else await this.publish("addon", addonId, name);
  }

  /** A connection's key was cleared on purpose here. */
  async withdrawIfGone(connectionId: string): Promise<void> {
    if (!(await this.options.platform.vault.hasSecret(connectionId))) {
      await this.withdraw("connection", connectionId);
    }
  }

  /** A key or secret was removed on purpose here, so the sealed copy goes too. */
  async withdraw(kind: SyncedSecretKind, id: string, name?: string): Promise<void> {
    const named = name === undefined ? "" : " AND name = ?";
    await this.options.store.batch([
      {
        sql: `DELETE FROM synced_secrets WHERE ownerKind = ? AND ownerId = ?${named}`,
        params: [kind, id, ...(name === undefined ? [] : [nameOf(kind, name)])],
      },
    ]);
  }

  /** After the sync code changed: seals every key here again, and drops copies this device can't. */
  async sealAgain(): Promise<void> {
    const { store } = this.options;
    const rows = await store.all<Pick<Row, "ownerKind" | "ownerId" | "name">>(
      "SELECT ownerKind, ownerId, name FROM synced_secrets",
    );
    for (const { ownerKind, ownerId, name } of rows) {
      if (!(await this.seal(ownerKind, ownerId, name)))
        await this.withdraw(ownerKind, ownerId, name);
    }
    await this.publishMissing();
  }

  /** Seals again what this device holds and nobody can open under the code in use. */
  async sealUnreadable(): Promise<void> {
    const { platform, store } = this.options;
    const rows = await store.all<Pick<Row, "ownerKind" | "ownerId" | "name" | "sealed">>(
      "SELECT ownerKind, ownerId, name, sealed FROM synced_secrets",
    );
    for (const { ownerKind, ownerId, name, sealed } of rows) {
      try {
        await platform.sync.openSecret(ownerKind, ownerId, name, sealed);
      } catch (error) {
        if (!(error instanceof PlatformError && error.code === "BAD_SECRET")) throw error;
        await this.seal(ownerKind, ownerId, name);
      }
    }
    await this.publishMissing();
  }

  /** Whatever this device holds that has no sealed copy yet. */
  async publishMissing(): Promise<void> {
    const { platform, store } = this.options;
    const have = new Set(
      (
        await store.all<{ ownerKind: string; ownerId: string; name: string }>(
          "SELECT ownerKind, ownerId, name FROM synced_secrets",
        )
      ).map((row) => `${row.ownerKind}/${row.ownerId}/${row.name}`),
    );
    const connections = await store.all<{ id: string }>(
      `SELECT id FROM connections AS c WHERE usesKey = 1 ${this.localFilter("AND")}`,
    );
    for (const { id } of connections) {
      if (have.has(`connection/${id}/`) || !(await platform.vault.hasSecret(id))) continue;
      await this.seal("connection", id, "");
    }
    for (const { id } of await store.all<{ id: string }>("SELECT id FROM addons")) {
      for (const { name } of await platform.addonSecrets.list(id)) {
        if (!have.has(`addon/${id}/${name}`)) await this.seal("addon", id, name);
      }
    }
  }

  /** Puts the keys that arrived into the saved keys. Runs one at a time, and a failure doesn't block the next run. */
  applyPending(): Promise<void> {
    const run = this.applying.catch(() => {}).then(() => this.apply());
    this.applying = run;
    return run;
  }

  private async apply(): Promise<void> {
    const { platform, store, events } = this.options;
    if (!(await this.isOn())) return;
    const rows = await store.all<Row>(
      `SELECT ownerKind, ownerId, name, sealed, updatedAt FROM synced_secrets
       WHERE appliedAt < updatedAt ORDER BY updatedAt`,
    );
    const landed = new Set<string>();
    for (const row of rows) {
      try {
        await platform.sync.openSecret(row.ownerKind, row.ownerId, row.name, row.sealed);
      } catch (error) {
        // A locked vault is waited out: sync itself waits too, and runs this when keys arrive after.
        if (error instanceof PlatformError && error.code === "VAULT_LOCKED") break;
        if (!(error instanceof PlatformError && error.code === "BAD_SECRET")) throw error;
        events.emit("notice", {
          code: "syncSecretUnreadable",
          details: { message: error.message },
        });
      }
      await store.batch([
        {
          sql: `UPDATE synced_secrets SET appliedAt = ?
                WHERE ownerKind = ? AND ownerId = ? AND name = ? AND updatedAt = ?`,
          params: [row.updatedAt, row.ownerKind, row.ownerId, row.name, row.updatedAt],
        },
      ]);
      if (row.ownerKind === "connection") landed.add(row.ownerId);
    }
    for (const id of landed) await this.fetchModels(id);
    if (landed.size > 0) events.changed("connections", ...landed);
  }

  /** The connection arrives apart from its key. Whichever comes last finds the models. */
  async fetchModels(connectionId: string): Promise<void> {
    const { platform, store, events } = this.options;
    const [found] = await store.all<{ id: string; hasModels: number }>(
      `SELECT id, EXISTS (SELECT 1 FROM model_catalog WHERE connectionId = connections.id) AS hasModels
       FROM connections WHERE id = ? AND usesKey = 1`,
      [connectionId],
    );
    if (!found || found.hasModels || !(await platform.vault.hasSecret(connectionId))) return;
    try {
      await this.options.refreshModels(connectionId);
      events.changed("models", connectionId);
    } catch (error) {
      events.emit("notice", {
        code: "syncModelsFailed",
        details: { message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async seal(kind: SyncedSecretKind, id: string, name: string): Promise<boolean> {
    const { platform, store } = this.options;
    if ((await this.options.codeKind()) !== "locked") return false;
    const sealed = await platform.sync.sealSecret(kind, id, name);
    if (sealed === null) return false;
    // Taken off in the meantime, so it may have been sealed under a code that lies open.
    if ((await this.options.codeKind()) !== "locked") return false;
    const now = store.now();
    await store.batch([
      {
        sql: `INSERT INTO synced_secrets (ownerKind, ownerId, name, sealed, updatedAt, appliedAt)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (ownerKind, ownerId, name) DO UPDATE SET
                sealed = excluded.sealed, updatedAt = excluded.updatedAt, appliedAt = excluded.appliedAt`,
        params: [kind, id, name, sealed, now, now],
      },
    ]);
    return true;
  }

  /**
   * Why a connection has no key here, for the message the user sees: `off` when key sync is off,
   * `local` when the service is on this network so its key never travels, `waiting` when it has
   * not arrived. Undefined when sync is not in play.
   */
  async whyMissing(id: string): Promise<"off" | "local" | "waiting" | undefined> {
    if (!(await this.isTravelling("connection", id))) return "local";
    return (await this.isOn()) ? "waiting" : "off";
  }

  private localFilter(join: "AND"): string {
    return this.options.isLocalSynced
      ? ""
      : `${join} NOT (${LOCAL_ADDRESS.replaceAll("$row.", "c.")})`;
  }

  /** Whether a connection's key may leave this device: not one for a model on this network. */
  private async isTravelling(kind: SyncedSecretKind, id: string): Promise<boolean> {
    if (kind === "addon") return true;
    const found = await this.options.store.all(
      `SELECT 1 FROM connections AS c WHERE id = ? AND usesKey = 1 ${this.localFilter("AND")}`,
      [id],
    );
    return found.length > 0;
  }
}
