import { ADDON_RESPONSE_LIMIT, checkAddonUrl, limitBody, ParallelLimit } from "../addon-net.js";
import { PlatformError, toPlatformError } from "../errors.js";
import { applySavedKey, checkPlainHttp } from "../net.js";
import type { DatabaseBridge, FileStore, PlatformBridge, SqlRow, VaultBridge } from "../types.js";
import { generateDeviceKey, VaultCore, type VaultStorage } from "../vault-core.js";
import type { DbWorkerRequest, DbWorkerResponse } from "./db-worker.js";
import { downloadFile, pickFilesWithInput } from "./dom.js";

const LOCK_NAME = "lazyinn-database";
const CHANNEL_NAME = "lazyinn-database";
const RELEASE_TIMEOUT_MS = 10_000;

type ChannelMessage =
  | { type: "release-request"; from: string }
  | { type: "released"; from: string };

function workerClient(worker: Worker) {
  let next = 1;
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  worker.onmessage = (event: MessageEvent<DbWorkerResponse>) => {
    const reply = event.data;
    const waiter = pending.get(reply.id);
    if (!waiter) return;
    pending.delete(reply.id);
    if (reply.ok) waiter.resolve(reply.value);
    else waiter.reject(toPlatformError(reply.error));
  };
  worker.onerror = (event) => {
    for (const waiter of pending.values()) {
      waiter.reject(new PlatformError("DB_ERROR", `The database worker failed: ${event.message}`));
    }
    pending.clear();
  };
  return <T>(op: string, ...args: unknown[]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = next;
      next += 1;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ id, op, args } satisfies DbWorkerRequest);
    });
}

/**
 * The web database: SQLite in a worker over OPFS. Only one window can hold it (Decision #30), so
 * opening uses a Web Lock, and `takeOver` asks the holder to let go over a BroadcastChannel.
 */
export function createWebDatabase(createWorker: () => Worker): DatabaseBridge {
  const call = workerClient(createWorker());
  const windowId = crypto.randomUUID();
  const channel = new BroadcastChannel(CHANNEL_NAME);
  const releaseHandlers = new Set<() => Promise<void>>();
  const closedListeners = new Set<() => void>();
  let releaseLock: (() => void) | undefined;
  let opened = false;

  async function letGo(): Promise<void> {
    if (!opened) return;
    for (const handler of releaseHandlers) {
      try {
        await handler();
      } catch (error) {
        console.error("A release handler failed before the database closed", error);
      }
    }
    await call("close");
    opened = false;
    releaseLock?.();
    releaseLock = undefined;
    for (const listener of closedListeners) listener();
  }

  channel.onmessage = (event: MessageEvent<ChannelMessage>) => {
    if (event.data.type === "release-request" && event.data.from !== windowId && opened) {
      void letGo();
    }
  };

  function hold(options: LockOptions): Promise<boolean> {
    return new Promise<boolean>((resolveAcquired, rejectAcquired) => {
      navigator.locks
        .request(LOCK_NAME, options, (lock) => {
          if (!lock) {
            resolveAcquired(false);
            return undefined;
          }
          resolveAcquired(true);
          return new Promise<void>((release) => {
            releaseLock = release;
          });
        })
        .catch((error: unknown) => {
          if ((error as Error).name === "AbortError") resolveAcquired(false);
          else rejectAcquired(error);
        });
    });
  }

  return {
    async open(options) {
      if (opened) return { persistent: await persisted() };
      if (!navigator.locks) {
        throw new PlatformError(
          "STORAGE_UNAVAILABLE",
          "This browser can't keep stories safely here",
        );
      }
      let acquired = await hold({ mode: "exclusive", ifAvailable: true });
      if (!acquired) {
        if (!options?.takeOver) {
          throw new PlatformError("DB_IN_USE", "The app is open in another window");
        }
        channel.postMessage({ type: "release-request", from: windowId } satisfies ChannelMessage);
        acquired = await hold({
          mode: "exclusive",
          signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
        });
        if (!acquired) {
          throw new PlatformError("DB_IN_USE", "The other window didn't let go of the database");
        }
      }
      try {
        await call("open");
      } catch (error) {
        releaseLock?.();
        releaseLock = undefined;
        throw error;
      }
      opened = true;
      return { persistent: await requestPersistence() };
    },
    onReleaseRequested(handler) {
      releaseHandlers.add(handler);
      return () => releaseHandlers.delete(handler);
    },
    onClosed(listener) {
      closedListeners.add(listener);
      return () => closedListeners.delete(listener);
    },
    query: (db, sql, params = []) => call<SqlRow[]>("query", db, sql, params),
    batch: (db, statements, options) => call("batch", db, statements, options),
    createWork: (from) => call("createWork", from),
    promoteWork: (reason) => call("promoteWork", reason),
    discardWork: () => call("discardWork"),
    listSafetyCopies: () => call("listSafetyCopies"),
    restoreSafetyCopy: (id) => call("restoreSafetyCopy", id),
    deleteSafetyCopy: (id) => call("deleteSafetyCopy", id),
  };
}

async function persisted(): Promise<boolean> {
  return (await navigator.storage?.persisted?.()) ?? false;
}

async function requestPersistence(): Promise<boolean> {
  if (await persisted()) return true;
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

async function opfsDir(name: string): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage?.getDirectory) {
    throw new PlatformError("STORAGE_UNAVAILABLE", "This browser has no private file storage");
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

async function writeOpfs(dir: FileSystemDirectoryHandle, name: string, data: Blob | Uint8Array) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(data as Blob);
    await writable.close();
  } catch (error) {
    await writable.abort();
    if ((error as DOMException).name === "QuotaExceededError") {
      throw new PlatformError("STORAGE_FULL", "There is no room left to save this", {
        cause: error,
      });
    }
    throw error;
  }
}

const HASH = /^[0-9a-f]{64}$/;

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createWebFileStore(): FileStore {
  const dir = () => opfsDir("files");
  return {
    async put(blob) {
      const hash = await sha256Hex(await blob.arrayBuffer());
      await writeOpfs(await dir(), hash, blob);
      return hash;
    },
    async get(hash) {
      if (!HASH.test(hash)) throw new Error(`Not a file hash: ${hash}`);
      try {
        const handle = await (await dir()).getFileHandle(hash);
        return await handle.getFile();
      } catch (error) {
        if ((error as DOMException).name === "NotFoundError") return undefined;
        throw error;
      }
    },
    async delete(hash) {
      if (!HASH.test(hash)) throw new Error(`Not a file hash: ${hash}`);
      try {
        await (await dir()).removeEntry(hash);
      } catch (error) {
        if ((error as DOMException).name !== "NotFoundError") throw error;
      }
    },
    async list() {
      const out = [];
      const d = await dir();
      for await (const [name, handle] of d as unknown as AsyncIterable<
        [string, FileSystemHandle]
      >) {
        if (handle.kind !== "file" || !HASH.test(name)) continue;
        const file = await (handle as FileSystemFileHandle).getFile();
        out.push({ hash: name, bytes: file.size, modifiedAt: file.lastModified });
      }
      return out;
    },
  };
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keyStore(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const open = indexedDB.open("lazyinn-vault", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("keys");
  const db = await idbRequest(open);
  return db.transaction("keys", mode).objectStore("keys");
}

/** The web vault: one encrypted OPFS file. Without a passphrase, its key can't be exported. */
export function createWebVault(): VaultCore {
  const storage: VaultStorage = {
    async read() {
      try {
        const handle = await (await opfsDir("vault")).getFileHandle("vault.json");
        return new Uint8Array(await (await handle.getFile()).arrayBuffer());
      } catch (error) {
        if ((error as DOMException).name === "NotFoundError") return undefined;
        throw error;
      }
    },
    write: async (bytes) => writeOpfs(await opfsDir("vault"), "vault.json", bytes),
    async remove() {
      try {
        await (await opfsDir("vault")).removeEntry("vault.json");
      } catch (error) {
        if ((error as DOMException).name !== "NotFoundError") throw error;
      }
    },
    async deviceKey(create) {
      const found = (await idbRequest((await keyStore("readonly")).get("device"))) as
        | CryptoKey
        | undefined;
      if (found || !create) return found;
      const key = await generateDeviceKey(false);
      await idbRequest((await keyStore("readwrite")).put(key, "device"));
      return key;
    },
    async removeDeviceKey() {
      await idbRequest((await keyStore("readwrite")).delete("device"));
    },
  };
  return new VaultCore(storage);
}

function vaultBridge(vault: VaultCore): VaultBridge {
  return {
    saveSecret: (id, key) => vault.saveSecret(id, key),
    hasSecret: (id) => vault.hasSecret(id),
    deleteSecret: (id) => vault.deleteSecret(id),
    status: () => vault.status(),
    unlock: (p) => vault.unlock(p),
    setPassphrase: (p) => vault.setPassphrase(p),
    reset: () => vault.reset(),
  };
}

async function webFetch(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, credentials: "omit", cache: "no-store" });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new PlatformError(
      "NETWORK_ERROR",
      "The connection failed. The server may be unreachable, or it may refuse requests from a browser.",
      { cause: error },
    );
  }
  if (response.type === "opaqueredirect") {
    throw new PlatformError("REDIRECT_BLOCKED", "The server redirected the request, so it stopped");
  }
  return response;
}

export type WebPlatformOptions = { createDbWorker: () => Worker };

export function createWebPlatform(options: WebPlatformOptions): PlatformBridge {
  const vault = createWebVault();
  const addonLimit = new ParallelLimit();
  return {
    target: "web",
    db: createWebDatabase(options.createDbWorker),
    files: createWebFileStore(),
    vault: vaultBridge(vault),
    async streamFetch(request) {
      let headers = request.headers ?? {};
      if (request.connectionId) {
        headers = applySavedKey(request.url, headers, await vault.readKey(request.connectionId));
      }
      checkPlainHttp(request.url);
      return webFetch(request.url, {
        method: request.method ?? "GET",
        headers,
        body: request.body,
        signal: request.signal,
        redirect: request.connectionId ? "manual" : "follow",
      });
    },
    addonFetch(request) {
      return addonLimit.run(request.addonId, async () => {
        const { isUserServer } = checkAddonUrl(request.url, request.allowed);
        if (isUserServer) checkPlainHttp(request.url);
        const host = new URL(request.url).host.toLowerCase();
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(request.headers ?? {})) {
          if (k.toLowerCase() !== "cookie") headers[k] = v;
        }
        for (const [header, name] of Object.entries(request.secretHeaders ?? {})) {
          const secret = await vault.readAddonSecret(request.addonId, name);
          const allowedHost = secret.host.toLowerCase();
          if (allowedHost !== host && allowedHost !== new URL(request.url).hostname.toLowerCase()) {
            throw new PlatformError(
              "ORIGIN_MISMATCH",
              `The secret ${name} belongs to ${secret.host}`,
            );
          }
          headers[header] = secret.value;
        }
        const response = await webFetch(request.url, {
          method: request.method ?? "GET",
          headers,
          body: request.body as BodyInit | undefined,
          signal: request.signal,
          redirect: "manual",
        });
        return new Response(limitBody(response.body, ADDON_RESPONSE_LIMIT), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      });
    },
    addonSecrets: {
      set: (addonId, name, value, host) => vault.setAddonSecret(addonId, name, value, host),
      list: (addonId) => vault.listAddonSecrets(addonId),
      delete: (addonId, name) => vault.deleteAddonSecret(addonId, name),
    },
    localNetwork: async () => "not-needed",
    keepRunning: async () => async () => {},
    async notify(note) {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
      new Notification(note.title, { body: note.body, tag: note.chatId });
    },
    async notifications(opts) {
      if (typeof Notification === "undefined") return "unsupported";
      if (Notification.permission === "default" && opts?.ask) {
        await Notification.requestPermission();
      }
      if (Notification.permission === "granted") return "granted";
      if (Notification.permission === "denied") return "denied";
      return "unknown";
    },
    pickFiles: (options) => pickFilesWithInput(options),
    async saveFile({ name, content }) {
      downloadFile(name, content);
      return "unknown";
    },
    async freeSpace() {
      const estimate = await navigator.storage?.estimate?.();
      if (!estimate?.quota) return undefined;
      return estimate.quota - (estimate.usage ?? 0);
    },
  };
}
