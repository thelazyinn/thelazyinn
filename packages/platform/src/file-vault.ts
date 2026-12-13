import { generateDeviceKey, VaultCore } from "./vault-core.js";

/** Small private files in the app's own data folder. `write` must replace the file in one step. */
export type PrivateFiles = {
  read(name: string): Promise<Uint8Array | undefined>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
};

const VAULT = "vault.json";
const KEY = "vault.key";

/** The key vault for targets with a private data folder: the desktop and Android. */
export function createFileVault(files: PrivateFiles): VaultCore {
  return new VaultCore({
    read: () => files.read(VAULT),
    write: (bytes) => files.write(VAULT, bytes),
    remove: () => files.remove(VAULT),
    async deviceKey(create) {
      const raw = await files.read(KEY);
      if (raw) {
        return crypto.subtle.importKey("raw", raw as Uint8Array<ArrayBuffer>, "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ]);
      }
      if (!create) return undefined;
      const key = await generateDeviceKey(true);
      await files.write(KEY, new Uint8Array(await crypto.subtle.exportKey("raw", key)));
      return key;
    },
    removeDeviceKey: () => files.remove(KEY),
  });
}
