import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FileStore } from "@thelazyinn/platform";

const HASH = /^[0-9a-f]{64}$/;

/** Files stored under their SHA-256 hash in one folder. */
export function nodeFileStore(dir: string): FileStore & {
  putBytes(bytes: Uint8Array): Promise<string>;
  getBytes(hash: string): Promise<Uint8Array | undefined>;
} {
  const path = (hash: string) => {
    if (!HASH.test(hash)) throw new Error(`Not a file hash: ${hash}`);
    return join(dir, hash);
  };
  async function putBytes(bytes: Uint8Array): Promise<string> {
    const hash = createHash("sha256").update(bytes).digest("hex");
    await mkdir(dir, { recursive: true });
    const target = path(hash);
    try {
      const now = new Date();
      await stat(target);
      await import("node:fs/promises").then((fs) => fs.utimes(target, now, now));
      return hash;
    } catch {
      const temp = join(dir, `.${randomUUID()}.part`);
      await writeFile(temp, bytes);
      await rename(temp, target);
      return hash;
    }
  }
  async function getBytes(hash: string): Promise<Uint8Array | undefined> {
    try {
      return new Uint8Array(await readFile(path(hash)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  return {
    putBytes,
    getBytes,
    put: async (blob) => putBytes(new Uint8Array(await blob.arrayBuffer())),
    get: async (hash) => {
      const bytes = await getBytes(hash);
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : undefined;
    },
    delete: async (hash) => rm(path(hash), { force: true }),
    list: async () => {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      const out = [];
      for (const name of names) {
        if (name.startsWith(".") && name.endsWith(".part")) {
          const info = await stat(join(dir, name));
          if (Date.now() - info.mtimeMs > 60_000) await rm(join(dir, name), { force: true });
          continue;
        }
        if (!HASH.test(name)) continue;
        const info = await stat(join(dir, name));
        out.push({ hash: name, bytes: info.size, modifiedAt: Math.round(info.mtimeMs) });
      }
      return out;
    },
  };
}
