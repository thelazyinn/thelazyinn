import { ADDON_RESPONSE_LIMIT, checkAddonUrl, limitBody, ParallelLimit } from "./addon-net.js";
import { PlatformError } from "./errors.js";
import { applySavedKey, checkPlainHttp } from "./net.js";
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
  send: { stream: Send; addon: Send },
): Pick<PlatformBridge, "vault" | "streamFetch" | "addonFetch" | "addonSecrets"> {
  const addonLimit = new ParallelLimit();
  return {
    vault: {
      saveSecret: (id, key) => vault.saveSecret(id, key),
      hasSecret: (id) => vault.hasSecret(id),
      deleteSecret: (id) => vault.deleteSecret(id),
      status: () => vault.status(),
      unlock: (p) => vault.unlock(p),
      setPassphrase: (p) => vault.setPassphrase(p),
      reset: () => vault.reset(),
    },
    async streamFetch(request) {
      let headers = request.headers ?? {};
      if (request.connectionId) {
        headers = applySavedKey(request.url, headers, await vault.readKey(request.connectionId));
      }
      checkPlainHttp(request.url);
      return send.stream(request.url, {
        method: request.method ?? "GET",
        headers,
        body: request.body,
        signal: request.signal,
        redirect: request.connectionId ? "error" : "follow",
      });
    },
    addonFetch(request) {
      return addonLimit.run(request.addonId, async () => {
        const { isUserServer } = checkAddonUrl(request.url, request.allowed);
        if (isUserServer) checkPlainHttp(request.url);
        const { host, hostname } = new URL(request.url);
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(request.headers ?? {})) {
          if (k.toLowerCase() !== "cookie") headers[k] = v;
        }
        for (const [header, name] of Object.entries(request.secretHeaders ?? {})) {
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
  };
}
