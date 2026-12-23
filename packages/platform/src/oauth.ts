/** Shared PKCE and OAuth token refresh helpers. Browser-safe, used only inside the device layer. */
import { PlatformError } from "./errors.js";
import { checkPlainHttp, originOf } from "./net.js";
import type { SavedKey } from "./types.js";
import type { VaultCore } from "./vault-core.js";

export type TokenSend = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: Uint8Array; signal?: AbortSignal },
) => Promise<Response>;

const REFRESH_MARGIN_MS = 60_000;
/** Several requests wait for one renewal, so it may not hang. */
const REFRESH_WITHIN_MS = 30_000;
const refreshes = new WeakMap<VaultCore, Map<string, Promise<SavedKey | null>>>();

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createPkce(): Promise<{
  state: string;
  verifier: string;
  challenge: string;
}> {
  const state = base64Url(globalThis.crypto.getRandomValues(new Uint8Array(24)));
  const verifier = base64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { state, verifier, challenge: base64Url(new Uint8Array(digest)) };
}

type TokenReply = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  error?: string;
};

async function postToken(
  tokenUrl: string,
  payload: Record<string, string>,
  send: TokenSend,
  signal?: AbortSignal,
): Promise<{ status: number; data: TokenReply }> {
  checkPlainHttp(tokenUrl);
  const response = await send(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: new TextEncoder().encode(JSON.stringify(payload)),
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as TokenReply;
  return { status: response.status, data };
}

export async function exchangeDriveCode(options: {
  helperUrl: string;
  apiOrigin: string;
  code: string;
  verifier: string;
  send: TokenSend;
  now?: () => number;
}): Promise<SavedKey> {
  const helperOrigin = originOf(options.helperUrl);
  const apiOrigin = originOf(options.apiOrigin);
  const tokenUrl = `${helperOrigin}/api/drive/token`;
  const { status, data } = await postToken(
    tokenUrl,
    { grant: "code", code: options.code, code_verifier: options.verifier },
    options.send,
  );
  if (status !== 200 || !data.access_token || !data.refresh_token) {
    throw new PlatformError(
      "NETWORK_ERROR",
      data.error === "denied"
        ? "Google Drive refused the sign-in"
        : "Google Drive sign-in couldn't be completed",
    );
  }
  const now = (options.now ?? Date.now)();
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
  return {
    origin: apiOrigin,
    headerName: "authorization",
    headerPrefix: "Bearer ",
    secret: data.refresh_token,
    oauth: {
      tokenUrl,
      accessToken: data.access_token,
      expiresAt: now + expiresIn * 1000,
    },
  };
}

/**
 * Renews an OAuth access token once across concurrent callers. Returns `null` only when Google says
 * that the sign-in no longer counts: any other refusal may pass.
 */
export function refreshOAuthKey(
  vault: VaultCore,
  connectionId: string,
  current: SavedKey,
  send: TokenSend,
  now: () => number = Date.now,
  within = REFRESH_WITHIN_MS,
): Promise<SavedKey | null> {
  let map = refreshes.get(vault);
  if (!map) {
    map = new Map();
    refreshes.set(vault, map);
  }
  const existing = map.get(connectionId);
  if (existing) return existing;

  const task = (async (): Promise<SavedKey | null> => {
    const oauth = current.oauth;
    if (!oauth) return current;
    const { status, data } = await postToken(
      oauth.tokenUrl,
      { grant: "refresh", refresh_token: current.secret },
      send,
      AbortSignal.timeout(within),
    );
    if (data.error === "denied") return null;
    if (status !== 200 || !data.access_token) {
      throw new PlatformError("NETWORK_ERROR", `Token refresh failed (${status})`);
    }
    const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
    const updated: SavedKey = {
      ...current,
      secret: data.refresh_token ?? current.secret,
      oauth: {
        tokenUrl: oauth.tokenUrl,
        accessToken: data.access_token,
        expiresAt: now() + expiresIn * 1000,
      },
    };
    await vault.saveSecret(connectionId, updated);
    return updated;
  })().finally(() => {
    map.delete(connectionId);
  });

  map.set(connectionId, task);
  return task;
}

function bearerHeaders(
  headers: Record<string, string> | undefined,
  token: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() !== "authorization") out[k] = v;
  }
  out.authorization = `Bearer ${token}`;
  return out;
}

/** Runs one storage request backed by an OAuth key, refreshing before expiry and once on 401. */
export async function runOAuthStorageFetch(options: {
  url: string;
  connectionId: string;
  key: SavedKey;
  headers?: Record<string, string>;
  vault: VaultCore;
  sendToken: TokenSend;
  sendRequest: (headers: Record<string, string>) => Promise<Response>;
  now?: () => number;
}): Promise<Response> {
  const { url, connectionId, vault, sendToken, sendRequest } = options;
  const now = options.now ?? Date.now;
  let key = options.key;
  if (originOf(url) !== key.origin) {
    throw new PlatformError(
      "ORIGIN_MISMATCH",
      `This key was saved for ${key.origin} and is never sent to ${originOf(url)}`,
    );
  }
  checkPlainHttp(url);
  const needsRefresh =
    !key.oauth?.accessToken || (key.oauth.expiresAt ?? 0) <= now() + REFRESH_MARGIN_MS;
  let didRefresh = false;
  if (needsRefresh) {
    const refreshed = await refreshOAuthKey(vault, connectionId, key, sendToken, now);
    if (!refreshed?.oauth?.accessToken) {
      return new Response(JSON.stringify({ error: { code: 401, message: "Sign in again" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    key = refreshed;
    didRefresh = true;
  }
  const first = await sendRequest(bearerHeaders(options.headers, key.oauth?.accessToken ?? ""));
  if (first.status !== 401 || didRefresh) return first;
  await first.body?.cancel();
  const refreshed = await refreshOAuthKey(vault, connectionId, key, sendToken, now);
  if (!refreshed?.oauth?.accessToken) return new Response(null, { status: 401 });
  return sendRequest(bearerHeaders(options.headers, refreshed.oauth.accessToken));
}
