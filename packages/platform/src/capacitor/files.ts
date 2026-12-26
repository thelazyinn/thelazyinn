import type { Directory, FilesystemPlugin } from "@capacitor/filesystem";
import { FILE_HASH, sha256Hex, toBase64 } from "../bytes.js";
import type { PrivateFiles } from "../file-vault.js";
import type { FileStore } from "../types.js";

/** Spelled out because importing the plugin's enum would pull the plugin into every build. */
export const DATA = "DATA" as Directory;
/** On an iPhone DATA is the folder that the Files app shows and iCloud copies. This one is neither. */
export const IOS_DATA = "LIBRARY_NO_CLOUD" as Directory;

const MISSING = "OS-PLUG-FILE-0008";
/** A multiple of 3, so each base64 piece stands alone. */
const PIECE = 3 * 256 * 1024;
const STALE_PART_MS = 60_000;

export async function ignoreMissing<T>(task: Promise<T>): Promise<T | undefined> {
  try {
    return await task;
  } catch (error) {
    if ((error as { code?: string }).code === MISSING) return undefined;
    throw error;
  }
}

/** Writes in pieces, so a large file never crosses to the native side in one message. */
export async function writeInPieces(
  filesystem: FilesystemPlugin,
  path: string,
  directory: Directory,
  bytes: Uint8Array,
): Promise<void> {
  const piece = (at: number) => toBase64(bytes.subarray(at, at + PIECE));
  await filesystem.writeFile({ path, directory, data: piece(0), recursive: true });
  for (let at = PIECE; at < bytes.length; at += PIECE) {
    await filesystem.appendFile({ path, directory, data: piece(at) });
  }
}

/** `convertFileSrc` turns a native file address into one the page can fetch. */
export type ConvertFileSrc = (uri: string) => string;

function folder(
  filesystem: FilesystemPlugin,
  convertFileSrc: ConvertFileSrc,
  name: string,
  directory: Directory,
) {
  const at = (file: string) => ({ path: `${name}/${file}`, directory });
  return {
    async read(file: string): Promise<Blob | undefined> {
      const found = await ignoreMissing(filesystem.stat(at(file)));
      if (!found) return undefined;
      const response = await fetch(convertFileSrc(found.uri), { cache: "no-store" });
      if (!response.ok) throw new Error(`Could not read ${name}/${file}: ${response.status}`);
      return response.blob();
    },
    /** Writes beside the target first, so a crash never leaves half a file under the real name. */
    async replace(file: string, bytes: Uint8Array): Promise<void> {
      const part = at(`.${crypto.randomUUID()}.part`);
      try {
        await writeInPieces(filesystem, part.path, directory, bytes);
        await filesystem.rename({
          from: part.path,
          to: at(file).path,
          directory,
          toDirectory: directory,
        });
      } catch (error) {
        await ignoreMissing(filesystem.deleteFile(part));
        throw error;
      }
    },
    async remove(file: string): Promise<void> {
      await ignoreMissing(filesystem.deleteFile(at(file)));
    },
    async list() {
      const found = await ignoreMissing(filesystem.readdir({ path: name, directory }));
      return found?.files ?? [];
    },
  };
}

export function createCapacitorFileStore(
  filesystem: FilesystemPlugin,
  convertFileSrc: ConvertFileSrc,
  directory = DATA,
): FileStore {
  const files = folder(filesystem, convertFileSrc, "files", directory);
  const checked = (hash: string) => {
    if (!FILE_HASH.test(hash)) throw new Error(`Not a file hash: ${hash}`);
    return hash;
  };
  return {
    async put(blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const hash = await sha256Hex(bytes);
      await files.replace(hash, bytes);
      return hash;
    },
    get: async (hash) => files.read(checked(hash)),
    delete: async (hash) => files.remove(checked(hash)),
    async list() {
      const out = [];
      for (const { name, size, mtime } of await files.list()) {
        if (FILE_HASH.test(name)) out.push({ hash: name, bytes: size, modifiedAt: mtime });
        else if (name.endsWith(".part") && mtime < Date.now() - STALE_PART_MS) {
          await files.remove(name);
        }
      }
      return out;
    },
  };
}

export function createCapacitorPrivateFiles(
  filesystem: FilesystemPlugin,
  convertFileSrc: ConvertFileSrc,
  directory = DATA,
): PrivateFiles {
  const files = folder(filesystem, convertFileSrc, "vault", directory);
  return {
    async read(name) {
      const blob = await files.read(name);
      return blob && new Uint8Array(await blob.arrayBuffer());
    },
    write: files.replace,
    remove: files.remove,
  };
}
