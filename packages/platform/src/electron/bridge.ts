import { BYTES_RESPONSE_LIMIT, limitResponse, STORAGE_RESPONSE_LIMIT } from "../addon-net.js";
import { toPlatformError } from "../errors.js";
import type {
  AddonFetchRequest,
  DatabaseBridge,
  PlatformBridge,
  StorageFetchRequest,
  StreamFetchRequest,
} from "../types.js";
import { pickFilesWithInput } from "../web/dom.js";
import type { DesktopApi, DesktopChannel, DesktopFetchEvent } from "./api.js";

function caller(api: DesktopApi) {
  return async <T>(channel: DesktopChannel, ...args: unknown[]): Promise<T> => {
    try {
      return (await api.invoke(channel, ...args)) as T;
    } catch (error) {
      throw toPlatformError(error);
    }
  };
}

type Pending = {
  head: (response: Response) => void;
  fail: (error: unknown) => void;
  controller?: ReadableStreamDefaultController<Uint8Array>;
};

function fetcher(api: DesktopApi, call: ReturnType<typeof caller>) {
  const pending = new Map<string, Pending>();
  api.onFetchEvent((event: DesktopFetchEvent) => {
    const entry = pending.get(event.id);
    if (!entry) return;
    switch (event.type) {
      case "head": {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            entry.controller = controller;
          },
          cancel() {
            pending.delete(event.id);
            void call("fetch:abort", event.id);
          },
        });
        const noBody = [101, 204, 205, 304].includes(event.status);
        entry.head(
          new Response(noBody ? null : body, {
            status: event.status,
            statusText: event.statusText,
            headers: event.headers,
          }),
        );
        break;
      }
      case "chunk":
        entry.controller?.enqueue(event.bytes);
        break;
      case "end":
        pending.delete(event.id);
        entry.controller?.close();
        break;
      case "error": {
        pending.delete(event.id);
        const error = toPlatformError(event.error);
        if (entry.controller) entry.controller.error(error);
        else entry.fail(error);
        break;
      }
    }
  });

  type Request = StreamFetchRequest | StorageFetchRequest | AddonFetchRequest;
  return (kind: "stream" | "addon" | "storage", request: Request) =>
    new Promise<Response>((resolve, reject) => {
      const { signal, ...rest } = request;
      if (signal?.aborted) {
        reject(new DOMException("The request was cancelled", "AbortError"));
        return;
      }
      const id = crypto.randomUUID();
      pending.set(id, { head: resolve, fail: reject });
      signal?.addEventListener("abort", () => {
        const entry = pending.get(id);
        pending.delete(id);
        void call("fetch:abort", id);
        const error = new DOMException("The request was cancelled", "AbortError");
        if (entry?.controller) entry.controller.error(error);
        else entry?.fail(error);
      });
      call("fetch:start", { ...rest, id, kind }).catch((error: unknown) => {
        pending.delete(id);
        reject(error);
      });
    });
}

/**
 * The desktop bridge in the window. The device layer lives in Electron's main process, so every
 * call goes there by channel name and saved keys never reach the page.
 */
export function createDesktopPlatform(api: DesktopApi): PlatformBridge {
  const call = caller(api);
  const fetchVia = fetcher(api, call);
  const closed = new Set<() => void>();
  api.onDbClosed(() => {
    for (const listener of closed) listener();
  });
  const opened = new Set<(chatId: string) => void>();
  let subscribed = false;
  const db =
    (op: string) =>
    (...args: unknown[]) =>
      call("db", op, ...args);
  const database = {
    open: db("open"),
    onReleaseRequested: () => () => {},
    onClosed(listener: () => void) {
      closed.add(listener);
      return () => closed.delete(listener);
    },
    query: db("query"),
    batch: db("batch"),
    createWork: db("createWork"),
    promoteWork: db("promoteWork"),
    discardWork: db("discardWork"),
    listSafetyCopies: db("listSafetyCopies"),
    restoreSafetyCopy: db("restoreSafetyCopy"),
    deleteSafetyCopy: db("deleteSafetyCopy"),
  } as DatabaseBridge;

  const vault =
    (op: string) =>
    (...args: unknown[]) =>
      call("vault", op, ...args);
  return {
    target: "electron",
    db: database,
    files: {
      async put(blob) {
        return call<string>("files", "put", new Uint8Array(await blob.arrayBuffer()));
      },
      async get(hash) {
        const bytes = await call<Uint8Array | undefined>("files", "get", hash);
        return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : undefined;
      },
      delete: (hash) => call("files", "delete", hash),
      list: () => call("files", "list"),
    },
    vault: {
      saveSecret: vault("saveSecret"),
      hasSecret: vault("hasSecret"),
      deleteSecret: vault("deleteSecret"),
      renameSecret: vault("renameSecret"),
      status: vault("status"),
      unlock: vault("unlock"),
      verifyPassphrase: vault("verifyPassphrase"),
      setPassphrase: vault("setPassphrase"),
      reset: vault("reset"),
    } as PlatformBridge["vault"],
    async streamFetch(request) {
      const response = await fetchVia("stream", request);
      return request.bytes ? limitResponse(response, BYTES_RESPONSE_LIMIT) : response;
    },
    async storageFetch(request) {
      return limitResponse(await fetchVia("storage", request), STORAGE_RESPONSE_LIMIT);
    },
    driveAuth: (request) => call("sync:driveAuth", request),
    addonFetch: (request) => fetchVia("addon", request),
    addonSecrets: {
      set: (...args) => call("addonSecrets", "set", ...args),
      list: (addonId) => call("addonSecrets", "list", addonId),
      delete: (...args) => call("addonSecrets", "delete", ...args),
    },
    sync: {
      create: (relay) => call("sync", "create", relay),
      joinWrapped: (wrapped, passphrase) => call("sync", "joinWrapped", wrapped, passphrase),
      wrap: (passphrase, rounds) => call("sync", "wrap", passphrase, rounds),
      checkWrapped: (wrapped, passphrase) => call("sync", "checkWrapped", wrapped, passphrase),
      stageRotation: (passphrase, relay, rounds) =>
        call("sync", "stageRotation", passphrase, relay, rounds),
      wrapStaged: () => call("sync", "wrapStaged"),
      hasRotation: () => call("sync", "hasRotation"),
      commitRotation: () => call("sync", "commitRotation"),
      cancelRotation: () => call("sync", "cancelRotation"),
      leave: () => call("sync", "leave"),
      status: () => call("sync", "status"),
      seal: (path, bytes) => call("sync", "seal", path, bytes),
      open: (path, bytes) => call("sync", "open", path, bytes),
      fileName: (fingerprint) => call("sync", "fileName", fingerprint),
      space: () => call("sync", "space"),
      roomId: () => call("sync", "roomId"),
      relay: () => call("sync", "relay"),
      sealSecret: (kind, id, name) => call("sync", "sealSecret", kind, id, name),
      openSecret: (kind, id, name, sealed) => call("sync", "openSecret", kind, id, name, sealed),
    },
    async keepRunning() {
      const id = await call<number>("keepRunning", "start");
      return async () => {
        await call("keepRunning", "stop", id);
      };
    },
    notify: (note) => call("notify", note),
    onNotificationOpened(listener) {
      opened.add(listener);
      if (!subscribed) {
        subscribed = true;
        api.onNotificationOpened((chatId) => {
          for (const each of opened) each(chatId);
        });
      }
      return () => opened.delete(listener);
    },
    notifications: (options) => call("notifications", options),
    pickFiles: (options) => pickFilesWithInput(options),
    async saveFile({ name, content }) {
      return call("saveFile", name, new Uint8Array(await content.arrayBuffer()));
    },
    freeSpace: () => call("freeSpace"),
    desktop: {
      titleBar: api.titleBar ?? "none",
      setCloseToTray: (on) => call("desktop:setCloseToTray", on),
      checkForUpdate: () => call("desktop:checkForUpdate"),
      installUpdate: (update) => call("desktop:installUpdate", update),
      quitAndInstall: () => call("desktop:quitAndInstall"),
      onUpdateProgress: (listener) => api.onUpdateProgress?.(listener) ?? (() => {}),
      openExternal: (url) => call("desktop:openExternal", url),
      isFullScreen: () => call("desktop:getFullScreen"),
      onFullScreenChange: (listener) => api.onFullScreenChange?.(listener) ?? (() => {}),
      onMenuCommand: (listener) => api.onMenuCommand?.(listener) ?? (() => {}),
      setTitleBarTheme: (theme) => call("desktop:setTitleBarTheme", theme),
    },
  };
}
