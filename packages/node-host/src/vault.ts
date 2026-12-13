import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateDeviceKey, VaultCore, type VaultStorage } from "@thelazyinn/platform";

async function readOptional(path: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function replace(path: string, bytes: Uint8Array): Promise<void> {
  const temp = `${path}.${randomUUID()}.part`;
  await writeFile(temp, bytes, { mode: 0o600 });
  await rename(temp, path);
}

/** The key vault as one file in the app's data folder, opened only by the main process. */
export function nodeVault(dir: string): VaultCore {
  const vaultPath = join(dir, "vault.json");
  const keyPath = join(dir, "vault.key");
  const storage: VaultStorage = {
    read: () => readOptional(vaultPath),
    write: async (bytes) => {
      await mkdir(dir, { recursive: true });
      await replace(vaultPath, bytes);
    },
    remove: () => rm(vaultPath, { force: true }),
    deviceKey: async (create) => {
      const raw = await readOptional(keyPath);
      if (raw) {
        return crypto.subtle.importKey("raw", raw as Uint8Array<ArrayBuffer>, "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ]);
      }
      if (!create) return undefined;
      const key = await generateDeviceKey(true);
      await mkdir(dir, { recursive: true });
      await replace(keyPath, new Uint8Array(await crypto.subtle.exportKey("raw", key)));
      return key;
    },
    removeDeviceKey: () => rm(keyPath, { force: true }),
  };
  return new VaultCore(storage);
}
