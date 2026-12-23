import { fromBase64, toBase64 } from "./bytes.js";
import { PlatformError } from "./errors.js";
import type { SavedKey, VaultStatus } from "./types.js";

/** Where a vault keeps its one file and, without a passphrase, its device key. */
export type VaultStorage = {
  read(): Promise<Uint8Array | undefined>;
  /** Must replace the file in one step. */
  write(bytes: Uint8Array): Promise<void>;
  remove(): Promise<void>;
  deviceKey(create: boolean): Promise<CryptoKey | undefined>;
  removeDeviceKey(): Promise<void>;
};

type AddonSecret = { value: string; host: string };
type VaultData = {
  connections: Record<string, SavedKey>;
  addons: Record<string, Record<string, AddonSecret>>;
  syncCode?: string;
  /** A code being moved to: set aside before the old one is given up, so a crash loses neither. */
  nextSyncCode?: string;
};

type VaultFile = {
  format: "lazyinn-vault/1";
  kdf: { salt: string; iterations: number } | null;
  iv: string;
  data: string;
  /** Which connections have a key, readable while locked. Never the keys themselves. */
  connectionIds: string[];
};

const PBKDF2_ITERATIONS = 600_000;
const subtle = () => globalThis.crypto.subtle;

async function passphraseKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
) {
  const base = await subtle().importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function generateDeviceKey(extractable: boolean): Promise<CryptoKey> {
  return subtle().generateKey({ name: "AES-GCM", length: 256 }, extractable, [
    "encrypt",
    "decrypt",
  ]);
}

/** Maps with no prototype, so ids like "constructor" or "__proto__" are only ever plain keys. */
function bare<T>(from: Record<string, T> = {}): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, from);
}

const empty = (): VaultData => ({ connections: bare(), addons: bare() });

function toBare(data: VaultData): VaultData {
  const addons = bare<Record<string, { value: string; host: string }>>();
  for (const [id, secrets] of Object.entries(data.addons ?? {})) addons[id] = bare(secrets);
  const { syncCode, nextSyncCode } = data;
  return {
    connections: bare(data.connections),
    addons,
    ...(syncCode && { syncCode }),
    ...(nextSyncCode && { nextSyncCode }),
  };
}

/**
 * One AES-256-GCM file holding AI keys and addon secrets, the same on every target. Nothing here
 * returns a secret to the caller
 * except `readKey`, which only device-layer code may call.
 */
export class VaultCore {
  private key: CryptoKey | undefined;
  private kdf: VaultFile["kdf"] = null;
  private data: VaultData | undefined;
  private loaded = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: VaultStorage) {}

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    const raw = await this.storage.read();
    if (!raw) {
      this.kdf = null;
      this.data = empty();
      this.key = await this.storage.deviceKey(true);
      this.loaded = true;
      return;
    }
    const file = JSON.parse(new TextDecoder().decode(raw)) as VaultFile;
    if (file.format !== "lazyinn-vault/1") {
      throw new PlatformError("DB_ERROR", "The key vault file has an unknown format");
    }
    this.kdf = file.kdf;
    if (!file.kdf) {
      const key = await this.storage.deviceKey(false);
      if (!key) {
        throw new PlatformError("SECRET_NOT_FOUND", "The key vault's device key is missing");
      }
      this.key = key;
      this.data = await this.decrypt(file, key);
    }
    this.loaded = true;
  }

  private async decrypt(file: VaultFile, key: CryptoKey): Promise<VaultData> {
    const plain = await subtle().decrypt(
      { name: "AES-GCM", iv: fromBase64(file.iv) },
      key,
      fromBase64(file.data),
    );
    return toBare(JSON.parse(new TextDecoder().decode(plain)) as VaultData);
  }

  private async save(): Promise<void> {
    if (!this.key || !this.data) throw new PlatformError("VAULT_LOCKED", "The key vault is locked");
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cipher = await subtle().encrypt(
      { name: "AES-GCM", iv },
      this.key,
      new TextEncoder().encode(JSON.stringify(this.data)),
    );
    const file: VaultFile = {
      format: "lazyinn-vault/1",
      kdf: this.kdf,
      iv: toBase64(iv),
      data: toBase64(new Uint8Array(cipher)),
      connectionIds: Object.keys(this.data.connections),
    };
    await this.storage.write(new TextEncoder().encode(JSON.stringify(file)));
  }

  private unlocked(): VaultData {
    if (!this.data)
      throw new PlatformError("VAULT_LOCKED", "Unlock saved keys with your passphrase first");
    return this.data;
  }

  status(): Promise<VaultStatus> {
    return this.serial(async () => {
      await this.load();
      if (!this.kdf) return "no-passphrase";
      return this.data ? "unlocked" : "locked";
    });
  }

  unlock(passphrase: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      if (!this.kdf || this.data) return;
      const raw = await this.storage.read();
      if (!raw) throw new PlatformError("SECRET_NOT_FOUND", "The key vault file is missing");
      const file = JSON.parse(new TextDecoder().decode(raw)) as VaultFile;
      const key = await passphraseKey(passphrase, fromBase64(this.kdf.salt), this.kdf.iterations);
      try {
        this.data = await this.decrypt(file, key);
      } catch (cause) {
        throw new PlatformError("WRONG_PASSPHRASE", "That passphrase is not right", { cause });
      }
      this.key = key;
    });
  }

  verifyPassphrase(passphrase: string): Promise<boolean> {
    return this.serial(async () => {
      await this.load();
      if (!this.kdf) return false;
      const raw = await this.storage.read();
      if (!raw) return false;
      const file = JSON.parse(new TextDecoder().decode(raw)) as VaultFile;
      const key = await passphraseKey(passphrase, fromBase64(this.kdf.salt), this.kdf.iterations);
      try {
        await this.decrypt(file, key);
        return true;
      } catch {
        return false;
      }
    });
  }

  setPassphrase(passphrase: string | null): Promise<void> {
    return this.serial(async () => {
      await this.load();
      this.unlocked();
      if (passphrase === null) {
        this.kdf = null;
        this.key = await this.storage.deviceKey(true);
        await this.save();
        return;
      }
      if (passphrase.length === 0) {
        throw new PlatformError("WRONG_PASSPHRASE", "A passphrase can't be empty");
      }
      const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
      this.kdf = { salt: toBase64(salt), iterations: PBKDF2_ITERATIONS };
      this.key = await passphraseKey(passphrase, salt, PBKDF2_ITERATIONS);
      await this.save();
      await this.storage.removeDeviceKey();
    });
  }

  /** Removes every saved key, for someone who forgot the passphrase. */
  reset(): Promise<void> {
    return this.serial(async () => {
      await this.storage.remove();
      await this.storage.removeDeviceKey();
      this.loaded = false;
      this.data = undefined;
      this.key = undefined;
      await this.load();
    });
  }

  saveSecret(connectionId: string, key: SavedKey): Promise<void> {
    return this.serial(async () => {
      await this.load();
      this.unlocked().connections[connectionId] = { ...key };
      await this.save();
    });
  }

  hasSecret(connectionId: string): Promise<boolean> {
    return this.serial(async () => {
      await this.load();
      if (!this.data) {
        const raw = await this.storage.read();
        if (!raw) return false;
        const file = JSON.parse(new TextDecoder().decode(raw)) as VaultFile;
        return file.connectionIds.includes(connectionId);
      }
      return connectionId in this.data.connections;
    });
  }

  deleteSecret(connectionId: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      delete this.unlocked().connections[connectionId];
      await this.save();
    });
  }

  renameSecret(from: string, to: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const connections = this.unlocked().connections;
      const found = connections[from];
      if (!found) {
        throw new PlatformError("SECRET_NOT_FOUND", "No key is saved for this connection");
      }
      connections[to] = found;
      if (from !== to) delete connections[from];
      await this.save();
    });
  }

  /** Device layer only. Never expose through a bridge. */
  readKey(connectionId: string): Promise<SavedKey> {
    return this.serial(async () => {
      await this.load();
      const found = this.unlocked().connections[connectionId];
      if (!found)
        throw new PlatformError("SECRET_NOT_FOUND", "No key is saved for this connection");
      return found;
    });
  }

  setAddonSecret(addonId: string, name: string, value: string, host: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const data = this.unlocked();
      data.addons[addonId] = bare({ ...data.addons[addonId], [name]: { value, host } });
      await this.save();
    });
  }

  listAddonSecrets(addonId: string): Promise<{ name: string; host: string }[]> {
    return this.serial(async () => {
      await this.load();
      const found = this.unlocked().addons[addonId] ?? {};
      return Object.entries(found).map(([name, s]) => ({ name, host: s.host }));
    });
  }

  deleteAddonSecret(addonId: string, name?: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const data = this.unlocked();
      if (name === undefined) delete data.addons[addonId];
      else if (data.addons[addonId]) delete data.addons[addonId][name];
      await this.save();
    });
  }

  syncStatus(): Promise<"none" | "ready" | "locked"> {
    return this.serial(async () => {
      await this.load();
      if (!this.data) return "locked";
      return this.data.syncCode ? "ready" : "none";
    });
  }

  setSyncCode(code: string | null): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const data = this.unlocked();
      if (code === null) {
        delete data.syncCode;
        delete data.nextSyncCode;
      } else {
        data.syncCode = code;
        // What was set aside was to replace another code.
        delete data.nextSyncCode;
      }
      await this.save();
    });
  }

  /** Sets a code aside to move to later. Null drops it. */
  setNextSyncCode(code: string | null): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const data = this.unlocked();
      if (code === null) delete data.nextSyncCode;
      else data.nextSyncCode = code;
      await this.save();
    });
  }

  readNextSyncCode(): Promise<string | undefined> {
    return this.serial(async () => {
      await this.load();
      return this.unlocked().nextSyncCode;
    });
  }

  /** The set-aside code becomes the code, in one write. */
  commitNextSyncCode(): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const data = this.unlocked();
      if (!data.nextSyncCode) {
        throw new PlatformError("SECRET_NOT_FOUND", "Sync has no new code to move to");
      }
      data.syncCode = data.nextSyncCode;
      delete data.nextSyncCode;
      await this.save();
    });
  }

  readSyncCode(): Promise<string> {
    return this.serial(async () => {
      await this.load();
      const { syncCode } = this.unlocked();
      if (!syncCode) throw new PlatformError("SECRET_NOT_FOUND", "Sync has no code on this device");
      return syncCode;
    });
  }

  /** Device layer only. */
  readAddonSecret(addonId: string, name: string): Promise<AddonSecret> {
    return this.serial(async () => {
      await this.load();
      const found = this.unlocked().addons[addonId]?.[name];
      if (!found)
        throw new PlatformError("SECRET_NOT_FOUND", `The addon secret ${name} is not set`);
      return found;
    });
  }
}
