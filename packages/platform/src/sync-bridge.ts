import { CodeError, type Keys, keysFromCode, newCode, parseCode } from "knapsync";
import { PlatformError } from "./errors.js";
import type { SyncBridge } from "./types.js";
import type { VaultCore } from "./vault-core.js";

/** The `sync` part of the bridge, for whichever layer holds the vault. */
export function createSyncBridge(vault: VaultCore): SyncBridge {
  let cached: { code: string; keys: Promise<Keys> } | undefined;
  const keys = async () => {
    const code = await vault.readSyncCode();
    if (cached?.code !== code) cached = { code, keys: keysFromCode(code) };
    return cached.keys;
  };
  return {
    async create(relay) {
      await vault.setSyncCode(await newCode(relay));
    },
    async join(typed) {
      let code: string;
      try {
        ({ code } = await parseCode(typed));
      } catch (cause) {
        if (!(cause instanceof CodeError)) throw cause;
        throw new PlatformError("BAD_SYNC_CODE", cause.message, { cause });
      }
      await vault.setSyncCode(code);
    },
    leave: () => vault.setSyncCode(null),
    status: () => vault.syncStatus(),
    showCode: () => vault.readSyncCode(),
    seal: async (path, bytes) => (await keys()).seal(path, bytes),
    open: async (path, bytes) => (await keys()).open(path, bytes),
    fileName: async (fingerprint) => (await keys()).fileName(fingerprint),
    space: async () => (await keys()).space(),
    roomId: async () => (await keys()).roomId(),
    relay: async () => (await keys()).relay(),
  };
}
