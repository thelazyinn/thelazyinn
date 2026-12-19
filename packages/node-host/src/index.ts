import { statfs } from "node:fs/promises";
import { join } from "node:path";
import {
  createSyncBridge,
  type PlatformBridge,
  PlatformError,
  type SyncCodeAccess,
} from "@thelazyinn/platform";
import { createNodeDbHost } from "./db.js";
import { nodeFileStore } from "./files.js";
import { nodeAddonFetch, nodeStorageFetch, nodeStreamFetch } from "./net.js";
import { nodeVault } from "./vault.js";

export { createNodeDbHost, nodeDbFileSystem } from "./db.js";
export { nodeFileStore } from "./files.js";
export { nodeAddonFetch, nodeDriveAuth, nodeStorageFetch, nodeStreamFetch } from "./net.js";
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
export function createNodePlatform(
  dataDir: string,
): PlatformBridge & { sync: SyncCodeAccess; close(): Promise<void> } {
  const host = createNodeDbHost(join(dataDir, "db"));
  const files = nodeFileStore(join(dataDir, "files"));
  const vault = nodeVault(join(dataDir, "vault"));
  const closed = new Set<() => void>();
  return {
    target: "electron",
    db: {
      open: async () => {
        await host.open();
        return { persistent: true };
      },
      onReleaseRequested: () => () => {},
      onClosed: (listener) => {
        closed.add(listener);
        return () => closed.delete(listener);
      },
      query: (db, sql, params) => host.query(db, sql, params),
      batch: (db, statements, options) => host.batch(db, statements, options),
      createWork: (from) => host.createWork(from),
      promoteWork: (reason) => host.promoteWork(reason),
      discardWork: () => host.discardWork(),
      listSafetyCopies: () => host.listSafetyCopies(),
      restoreSafetyCopy: (id) => host.restoreSafetyCopy(id),
      deleteSafetyCopy: (id) => host.deleteSafetyCopy(id),
    },
    files,
    vault: {
      saveSecret: (id, key) => vault.saveSecret(id, key),
      hasSecret: (id) => vault.hasSecret(id),
      deleteSecret: (id) => vault.deleteSecret(id),
      renameSecret: (from, to) => vault.renameSecret(from, to),
      status: () => vault.status(),
      unlock: (p) => vault.unlock(p),
      verifyPassphrase: (p) => vault.verifyPassphrase(p),
      setPassphrase: (p) => vault.setPassphrase(p),
      reset: () => vault.reset(),
    },
    sync: createSyncBridge(vault),
    streamFetch: (request) => nodeStreamFetch(request, vault),
    storageFetch: (request) => nodeStorageFetch(request, vault),
    driveAuth: async () => {
      throw new PlatformError("STORAGE_UNAVAILABLE", "Google Drive sign-in needs a browser");
    },
    addonFetch: (request) => nodeAddonFetch(request, vault),
    addonSecrets: {
      set: (addonId, name, value, host) => vault.setAddonSecret(addonId, name, value, host),
      list: (addonId) => vault.listAddonSecrets(addonId),
      delete: (addonId, name) => vault.deleteAddonSecret(addonId, name),
    },
    keepRunning: async () => async () => {},
    notify: async () => {},
    notifications: async () => "unsupported",
    onNotificationOpened: () => () => {},
    pickFiles: async () => {
      throw new PlatformError("STORAGE_UNAVAILABLE", "There is no file picker here");
    },
    saveFile: async () => "unknown",
    freeSpace: () => freeSpaceAt(dataDir),
    close: async () => {
      await host.close();
      for (const listener of closed) listener();
    },
  };
}
