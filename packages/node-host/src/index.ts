import { statfs } from "node:fs/promises";
import { join } from "node:path";
import { type PlatformBridge, PlatformError } from "@thelazyinn/platform";
import { createNodeDbHost } from "./db.js";
import { nodeFileStore } from "./files.js";
import { nodeAddonFetch, nodeStreamFetch } from "./net.js";
import { nodeVault } from "./vault.js";

export { createNodeDbHost, nodeDbFileSystem } from "./db.js";
export { nodeFileStore } from "./files.js";
export { nodeAddonFetch, nodeStreamFetch } from "./net.js";
export { nodeVault } from "./vault.js";

export async function freeSpaceAt(dir: string): Promise<number | undefined> {
  try {
    const info = await statfs(dir);
    return info.bavail * info.bsize;
  } catch {
    return undefined;
  }
}

/**
 * The whole bridge in one Node process. Tests use it, and it is the reference for the Electron
 * split, where the same parts run in the main process and a database helper process.
 */
export function createNodePlatform(dataDir: string): PlatformBridge & { close(): void } {
  const host = createNodeDbHost(join(dataDir, "db"));
  const files = nodeFileStore(join(dataDir, "files"));
  const vault = nodeVault(join(dataDir, "vault"));
  const closed = new Set<() => void>();
  const wrap = async <T>(task: () => T): Promise<T> => task();
  return {
    target: "electron",
    db: {
      open: async () => {
        host.open();
        return { persistent: true };
      },
      onReleaseRequested: () => () => {},
      onClosed: (listener) => {
        closed.add(listener);
        return () => closed.delete(listener);
      },
      query: (db, sql, params) => wrap(() => host.query(db, sql, params)),
      batch: (db, statements, options) => wrap(() => host.batch(db, statements, options)),
      createWork: (from) => wrap(() => host.createWork(from)),
      promoteWork: (reason) => wrap(() => host.promoteWork(reason)),
      discardWork: () => wrap(() => host.discardWork()),
      listSafetyCopies: () => wrap(() => host.listSafetyCopies()),
      restoreSafetyCopy: (id) => wrap(() => host.restoreSafetyCopy(id)),
      deleteSafetyCopy: (id) => wrap(() => host.deleteSafetyCopy(id)),
    },
    files,
    vault: {
      saveSecret: (id, key) => vault.saveSecret(id, key),
      hasSecret: (id) => vault.hasSecret(id),
      deleteSecret: (id) => vault.deleteSecret(id),
      status: () => vault.status(),
      unlock: (p) => vault.unlock(p),
      setPassphrase: (p) => vault.setPassphrase(p),
      reset: () => vault.reset(),
    },
    streamFetch: (request) => nodeStreamFetch(request, vault),
    addonFetch: (request) => nodeAddonFetch(request, vault),
    addonSecrets: {
      set: (addonId, name, value, host) => vault.setAddonSecret(addonId, name, value, host),
      list: (addonId) => vault.listAddonSecrets(addonId),
      delete: (addonId, name) => vault.deleteAddonSecret(addonId, name),
    },
    localNetwork: async () => "not-needed",
    keepRunning: async () => async () => {},
    notify: async () => {},
    notifications: async () => "unsupported",
    pickFiles: async () => {
      throw new PlatformError("STORAGE_UNAVAILABLE", "There is no file picker here");
    },
    saveFile: async () => "unknown",
    freeSpace: () => freeSpaceAt(dataDir),
    close: () => {
      host.close();
      for (const listener of closed) listener();
    },
  };
}
