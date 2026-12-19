import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import {
  ADDON_RESPONSE_LIMIT,
  type AddonFetchRequest,
  addonHeaders,
  applySavedKey,
  authorizeStorage,
  checkAddonResolvedAddress,
  checkAddonUrl,
  checkPlainHttp,
  classifyIp,
  createPkce,
  type DriveAuthRequest,
  exchangeDriveCode,
  limitBody,
  originOf,
  ParallelLimit,
  PlatformError,
  runOAuthStorageFetch,
  type StorageFetchRequest,
  type StreamFetchRequest,
  type VaultCore,
} from "@thelazyinn/platform";

type Checker = (address: string) => void;

/** Looks the name up, checks every address it gave, and answers in the form Node asked for. */
function checkedLookup(check: Checker): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, "", 0);
        return;
      }
      const list = addresses as unknown as LookupAddress[];
      try {
        if (list.length === 0)
          throw new PlatformError("NETWORK_ERROR", `${hostname} has no address`);
        for (const entry of list) check(entry.address);
      } catch (refused) {
        callback(refused as NodeJS.ErrnoException, "", 0);
        return;
      }
      if (options.all) {
        (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
        return;
      }
      const first = list[0] as LookupAddress;
      callback(null, first.address, first.family);
    });
  };
}

type RawResponse = {
  status: number;
  statusText: string;
  headers: Headers;
  body: ReadableStream<Uint8Array>;
};

/** One HTTP request without following redirects, with the connected address checked first. */
function requestOnce(
  url: URL,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string | Uint8Array;
    signal?: AbortSignal;
    check: Checker;
    /** Never shares a connection with other requests. */
    isAlone?: boolean;
  },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    if (init.signal?.aborted) {
      reject(new DOMException("The request was cancelled", "AbortError"));
      return;
    }
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(url, {
      method: init.method,
      headers: init.headers,
      lookup: checkedLookup(init.check),
      signal: init.signal,
      ...(init.isAlone && { agent: false }),
    });
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (classifyIp(literal)) {
      try {
        init.check(literal);
      } catch (refused) {
        req.destroy();
        reject(refused);
        return;
      }
    }
    req.on("error", (error) => {
      if (error instanceof PlatformError) reject(error);
      else if ((error as Error).name === "AbortError" || init.signal?.aborted) {
        reject(new DOMException("The request was cancelled", "AbortError"));
      } else reject(new PlatformError("NETWORK_ERROR", (error as Error).message, { cause: error }));
    });
    req.on("response", (res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) for (const item of v) headers.append(k, item);
        else if (v !== undefined) headers.set(k, v);
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          res.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
          res.on("end", () => controller.close());
          res.on("error", (error) => {
            controller.error(
              init.signal?.aborted
                ? new DOMException("The request was cancelled", "AbortError")
                : new PlatformError("NETWORK_ERROR", error.message, { cause: error }),
            );
          });
          res.on("aborted", () => {
            controller.error(
              init.signal?.aborted
                ? new DOMException("The request was cancelled", "AbortError")
                : new PlatformError("NETWORK_ERROR", "The connection closed during the reply"),
            );
          });
        },
        cancel() {
          res.destroy();
        },
      });
      resolve({ status: res.statusCode ?? 0, statusText: res.statusMessage ?? "", headers, body });
    });
    // Ending with the whole body lets Node send its length instead of chunks.
    req.end(init.body);
  });
}

function toResponse(raw: RawResponse): Response {
  const noBody =
    raw.status === 204 || raw.status === 304 || (raw.status >= 100 && raw.status < 200);
  return new Response(noBody ? null : raw.body, {
    status: Math.max(raw.status, 200),
    statusText: raw.statusText,
    headers: raw.headers,
  });
}

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

async function sendOnce(
  request: StreamFetchRequest | StorageFetchRequest,
  headers: Record<string, string>,
): Promise<Response> {
  checkPlainHttp(request.url);
  const raw = await requestOnce(new URL(request.url), {
    method: request.method ?? "GET",
    headers,
    body: request.body,
    signal: request.signal,
    check: (address) => checkPlainHttp(request.url, address),
  });
  if (request.connectionId && isRedirect(raw.status)) {
    await raw.body.cancel();
    throw new PlatformError(
      "REDIRECT_BLOCKED",
      "A request carrying a key was redirected, so it stopped",
    );
  }
  return toResponse(raw);
}

export async function nodeStreamFetch(
  request: StreamFetchRequest,
  vault: VaultCore,
): Promise<Response> {
  let headers = request.headers ?? {};
  if (request.connectionId) {
    const key = await vault.readKey(request.connectionId);
    headers = applySavedKey(request.url, headers, key);
  }
  return sendOnce(request, headers);
}

export async function nodeStorageFetch(
  request: StorageFetchRequest,
  vault: VaultCore,
): Promise<Response> {
  if (request.connectionId) {
    const key = await vault.readKey(request.connectionId);
    if (key.oauth) {
      return runOAuthStorageFetch({
        url: request.url,
        connectionId: request.connectionId,
        key,
        headers: request.headers,
        vault,
        sendToken: (url, init) =>
          sendOnce(
            {
              url,
              method: init.method,
              headers: init.headers,
              body: init.body,
              connectionId: request.connectionId,
            },
            init.headers,
          ),
        sendRequest: (headers) => sendOnce(request, headers),
      });
    }
    const headers = await authorizeStorage(request, key);
    return sendOnce(request, headers);
  }
  return sendOnce(request, request.headers ?? {});
}

const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

/** Runs Google Drive PKCE sign-in in Node using a temporary 127.0.0.1 loopback server. */
export async function nodeDriveAuth(
  request: DriveAuthRequest,
  vault: VaultCore,
  openBrowser: (url: string) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<void> {
  const helperOrigin = originOf(request.helperUrl);
  const apiOrigin = originOf(request.apiOrigin);
  checkPlainHttp(helperOrigin);
  checkPlainHttp(apiOrigin);
  const { state, verifier, challenge } = await createPkce();

  let server: http.Server | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      server?.closeAllConnections();
      server?.close();
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException("Sign-in cancelled", "AbortError")));
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    server = http.createServer((req, res) => {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      if (parsed.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const gotState = parsed.searchParams.get("state");
      const gotCode = parsed.searchParams.get("code");
      const gotError = parsed.searchParams.get("error");
      if (gotState !== state) {
        res.writeHead(400, { "content-type": "text/plain" }).end("Sign-in state did not match.");
        return;
      }
      const heading =
        gotError || !gotCode
          ? "Sign-in cancelled. You can close this tab."
          : "You're signed in. You can close this tab.";
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(
        `<!doctype html><meta charset=utf-8><body style='font-family:system-ui,sans-serif;background:#181311;color:#f5f0eb;display:grid;place-items:center;min-height:100vh;margin:0'><h1>${heading}</h1></body>`,
      );
      if (gotError || !gotCode) {
        finish(() =>
          reject(
            new PlatformError(
              "NETWORK_ERROR",
              gotError === "access_denied"
                ? "Google Drive sign-in was cancelled"
                : "Google Drive sign-in didn't return a code",
            ),
          ),
        );
        return;
      }
      finish(() => resolve(gotCode));
    });

    server.on("error", (error) =>
      finish(() => reject(new PlatformError("NETWORK_ERROR", error.message, { cause: error }))),
    );
    server.listen(0, "127.0.0.1", () => {
      const addr = server?.address();
      if (!addr || typeof addr === "string") {
        finish(() => reject(new PlatformError("NETWORK_ERROR", "Couldn't open local callback")));
        return;
      }
      const startUrl = new URL(`${helperOrigin}/api/drive/start`);
      startUrl.searchParams.set("mode", "desktop");
      startUrl.searchParams.set("port", String(addr.port));
      startUrl.searchParams.set("state", state);
      startUrl.searchParams.set("code_challenge", challenge);
      timer = setTimeout(
        () =>
          finish(() =>
            reject(new PlatformError("NETWORK_ERROR", "Google Drive sign-in timed out")),
          ),
        AUTH_TIMEOUT_MS,
      );
      Promise.resolve(openBrowser(startUrl.href)).catch((error: unknown) =>
        finish(() =>
          reject(
            error instanceof PlatformError
              ? error
              : new PlatformError("NETWORK_ERROR", (error as Error).message, { cause: error }),
          ),
        ),
      );
    });
  });

  const saved = await exchangeDriveCode({
    helperUrl: helperOrigin,
    apiOrigin,
    code,
    verifier,
    send: (url, init) =>
      sendOnce(
        { url, method: init.method, headers: init.headers, body: init.body, signal },
        init.headers,
      ),
  });
  await vault.saveSecret(request.connectionId, saved);
}

const addonLimit = new ParallelLimit();

export async function nodeAddonFetch(
  request: AddonFetchRequest,
  vault: VaultCore,
): Promise<Response> {
  return addonLimit.run(request.addonId, async () => {
    let url = new URL(request.url);
    let method: string = request.method ?? "GET";
    let body = request.body;
    const hasSecret = Object.keys(request.secretHeaders ?? {}).length > 0;
    for (let hop = 0; hop < 6; hop += 1) {
      const { isUserServer } = checkAddonUrl(url.href, request.allowed);
      if (isUserServer) checkPlainHttp(url.href);
      const headers = addonHeaders(request.headers);
      for (const [header, name] of Object.entries(addonHeaders(request.secretHeaders))) {
        const secret = await vault.readAddonSecret(request.addonId, name);
        if (
          secret.host.toLowerCase() !== url.host.toLowerCase() &&
          secret.host.toLowerCase() !== url.hostname.toLowerCase()
        ) {
          throw new PlatformError(
            "ORIGIN_MISMATCH",
            `The secret ${name} belongs to ${secret.host}`,
          );
        }
        headers[header] = secret.value;
      }
      const raw = await requestOnce(url, {
        method,
        headers,
        body,
        signal: request.signal,
        isAlone: true,
        check: (address) => {
          checkAddonResolvedAddress(address, isUserServer);
          if (isUserServer) checkPlainHttp(url.href, address);
        },
      });
      const location = raw.headers.get("location");
      if (isRedirect(raw.status) && location) {
        await raw.body.cancel();
        if (hasSecret) {
          throw new PlatformError("REDIRECT_BLOCKED", "A request carrying a secret was redirected");
        }
        url = new URL(location, url);
        if (
          raw.status === 303 ||
          ((raw.status === 301 || raw.status === 302) && method === "POST")
        ) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      const response = toResponse(raw);
      const limited = limitBody(response.body, ADDON_RESPONSE_LIMIT);
      return new Response(limited, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    throw new PlatformError("REDIRECT_BLOCKED", "Too many redirects");
  });
}
