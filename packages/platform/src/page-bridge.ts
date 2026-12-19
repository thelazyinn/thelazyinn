import {
  ADDON_RESPONSE_LIMIT,
  addonHeaders,
  BYTES_RESPONSE_LIMIT,
  checkAddonUrl,
  limitResponse,
  ParallelLimit,
  STORAGE_RESPONSE_LIMIT,
} from "./addon-net.js";
import { PlatformError } from "./errors.js";
import { applySavedKey, authorizeStorage, checkPlainHttp } from "./net.js";
import { runOAuthStorageFetch } from "./oauth.js";
import { createSyncBridge } from "./sync-bridge.js";
import type { PlatformBridge } from "./types.js";
import type { VaultCore } from "./vault-core.js";

export type PageRequest = {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  /** "error" fails with REDIRECT_BLOCKED instead of following. */
  redirect: "follow" | "error";
};
export type Send = (url: string, request: PageRequest) => Promise<Response>;

/**
 * The vault and request rules for targets where the page itself adds saved keys: the web and
 * Android. On the desktop the main process does this instead.
 */
export function createPageBridge(
  vault: VaultCore,
  send: { stream: Send; addon: Send; bytes: Send; storage: Send },
): Pick<
  PlatformBridge,
  "vault" | "streamFetch" | "storageFetch" | "addonFetch" | "addonSecrets" | "sync"
> {
  const addonLimit = new ParallelLimit();
  return {
    sync: createSyncBridge(vault),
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
    async streamFetch(request) {
      if (request.body instanceof Uint8Array && !request.bytes) {
        throw new TypeError("Only text can be streamed; set bytes to send bytes");
      }
      let headers = request.headers ?? {};
      if (request.connectionId) {
        headers = applySavedKey(request.url, headers, await vault.readKey(request.connectionId));
      }
      checkPlainHttp(request.url);
      const response = await (request.bytes ? send.bytes : send.stream)(request.url, {
        method: request.method ?? "GET",
        headers,
        body: request.body,
        signal: request.signal,
        redirect: request.connectionId ? "error" : "follow",
      });
      return request.bytes ? limitResponse(response, BYTES_RESPONSE_LIMIT) : response;
    },
    async storageFetch(request) {
      if (request.connectionId) {
        const key = await vault.readKey(request.connectionId);
        if (key.oauth) {
          const response = await runOAuthStorageFetch({
            url: request.url,
            connectionId: request.connectionId,
            key,
            headers: request.headers,
            vault,
            sendToken: (url, init) => send.storage(url, { ...init, redirect: "error" }),
            sendRequest: (headers) =>
              send.storage(request.url, {
                method: request.method,
                headers,
                body: request.body,
                signal: request.signal,
                redirect: "error",
              }),
          });
          return limitResponse(response, STORAGE_RESPONSE_LIMIT);
        }
        const headers = await authorizeStorage(request, key);
        checkPlainHttp(request.url);
        const response = await send.storage(request.url, {
          method: request.method,
          headers,
          body: request.body,
          signal: request.signal,
          redirect: "error",
        });
        return limitResponse(response, STORAGE_RESPONSE_LIMIT);
      }
      checkPlainHttp(request.url);
      const response = await send.storage(request.url, {
        method: request.method,
        headers: request.headers ?? {},
        body: request.body,
        signal: request.signal,
        redirect: "follow",
      });
      return limitResponse(response, STORAGE_RESPONSE_LIMIT);
    },
    addonFetch(request) {
      return addonLimit.run(request.addonId, async () => {
        const { isUserServer } = checkAddonUrl(request.url, request.allowed);
        if (isUserServer) checkPlainHttp(request.url);
        const { host, hostname } = new URL(request.url);
        const headers = addonHeaders(request.headers);
        for (const [header, name] of Object.entries(addonHeaders(request.secretHeaders))) {
          const secret = await vault.readAddonSecret(request.addonId, name);
          const allowedHost = secret.host.toLowerCase();
          if (allowedHost !== host.toLowerCase() && allowedHost !== hostname.toLowerCase()) {
            throw new PlatformError(
              "ORIGIN_MISMATCH",
              `The secret ${name} belongs to ${secret.host}`,
            );
          }
          headers[header] = secret.value;
        }
        const response = await send.addon(request.url, {
          method: request.method ?? "GET",
          headers,
          body: request.body,
          signal: request.signal,
          redirect: "error",
        });
        return limitResponse(response, ADDON_RESPONSE_LIMIT);
      });
    },
    addonSecrets: {
      set: (addonId, name, value, host) => vault.setAddonSecret(addonId, name, value, host),
      list: (addonId) => vault.listAddonSecrets(addonId),
      delete: (addonId, name) => vault.deleteAddonSecret(addonId, name),
    },
  };
}
