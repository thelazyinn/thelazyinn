import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createFileVault, type VaultCore } from "@thelazyinn/platform";

/** The key vault as one file in the app's data folder, opened only by the main process. */
export function nodeVault(dir: string): VaultCore {
  return createFileVault({
    async read(name) {
      try {
        return new Uint8Array(await readFile(join(dir, name)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
    async write(name, bytes) {
      await mkdir(dir, { recursive: true });
      const path = join(dir, name);
      const temp = `${path}.${randomUUID()}.part`;
      await writeFile(temp, bytes, { mode: 0o600 });
      await rename(temp, path);
    },
    remove: (name) => rm(join(dir, name), { force: true }),
  });
}
