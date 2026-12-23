/**
 * Stateless Google Drive OAuth helper for The Lazy Inn.
 * Keeps no database, cookies, or logs; only exchanges PKCE authorization codes and
 * refreshes access tokens so the Google client secret never ships inside the app.
 * Adds one to an anonymous total for each, without saying whose it was.
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const ANDROID_CALLBACK = "thelazyinn://drive/callback";

const STATIC_ORIGINS = new Set(["https://web.thelazyinn.app", "https://thelazyinn.app"]);

const NO_STORE = {
  "cache-control": "no-store, max-age=0",
  "referrer-policy": "no-referrer",
};

export type HelperConfig = {
  clientId: string;
  clientSecret: string;
  authUrl?: string;
  tokenUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** Where totals are added up (`apps/counter`). Without it nothing is counted. */
  count?: { url: string; key: string };
  random?: () => number;
};

/** One renewal in this many is counted, and stands for all of them. */
const RENEWAL_WEIGHT = 10;
const COUNT_WITHIN = 500;

type StateEnvelope =
  | { mode: "web"; origin: string; state: string }
  | { mode: "desktop"; port: number; state: string }
  | { mode: "android"; state: string };

export function isAllowedWebOrigin(origin: string): boolean {
  if (STATIC_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export function isValidPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

export function isValidToken(value: unknown): value is string {
  return (
    typeof value === "string" && value.length >= 16 && value.length <= 256 && /^[\w-]+$/.test(value)
  );
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function parseEnvelope(raw: string | null): StateEnvelope | null {
  if (!raw || raw.length > 1024) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(raw));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (!isValidToken(obj.state)) return null;
  if (obj.mode === "web" && typeof obj.origin === "string" && isAllowedWebOrigin(obj.origin)) {
    return { mode: "web", origin: obj.origin, state: obj.state };
  }
  if (obj.mode === "desktop" && isValidPort(obj.port)) {
    return { mode: "desktop", port: obj.port, state: obj.state };
  }
  if (obj.mode === "android") {
    return { mode: "android", state: obj.state };
  }
  return null;
}

function helperOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(/:$/, "");
  if (host && (proto === "https" || proto === "http")) return `${proto}://${host}`;
  return url.origin;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function htmlPage(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;background:#181311;color:#f5f0eb;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}a{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:10px;background:#e09f5a;color:#181311;font-weight:600;text-decoration:none}p{max-width:34ch;line-height:1.5;color:#d6ccc2}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE },
  });
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || !isAllowedWebOrigin(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "origin",
  };
}

function jsonReply(request: Request, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...NO_STORE, ...corsHeaders(request) },
  });
}

export function configFromEnv(): HelperConfig | null {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const clientId = env?.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env?.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const url = env?.COUNT_URL?.trim();
  const key = env?.COUNT_KEY?.trim();
  return { clientId, clientSecret, ...(url && key && { count: { url, key } }) };
}

export function createDriveHelper(config: HelperConfig) {
  const authUrl = config.authUrl ?? GOOGLE_AUTH_URL;
  const tokenUrl = config.tokenUrl ?? GOOGLE_TOKEN_URL;
  const doFetch = config.fetch ?? globalThis.fetch;
  const random = config.random ?? Math.random;

  /** Sends only what happened, never who. A total that is off by one matters less than signing in. */
  async function count(grant: unknown): Promise<void> {
    if (!config.count) return;
    const isRenewal = grant === "refresh";
    if (isRenewal && random() * RENEWAL_WEIGHT >= 1) return;
    await doFetch(`${config.count.url}/sign-in`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.count.key}`,
      },
      body: JSON.stringify(
        isRenewal ? { kind: "renewal", weight: RENEWAL_WEIGHT } : { kind: "sign-in", weight: 1 },
      ),
      signal: AbortSignal.timeout(COUNT_WITHIN),
    }).catch(() => undefined);
  }

  return {
    start(request: Request): Response {
      const url = new URL(request.url);
      const mode = url.searchParams.get("mode");
      const state = url.searchParams.get("state");
      const challenge = url.searchParams.get("code_challenge");
      if (!isValidToken(state) || !isValidToken(challenge)) {
        return new Response("Missing or invalid sign-in parameters", {
          status: 400,
          headers: NO_STORE,
        });
      }
      let envelope: StateEnvelope;
      if (mode === "web") {
        const origin = url.searchParams.get("origin") ?? "";
        if (!isAllowedWebOrigin(origin)) {
          return new Response("Origin not allowed", { status: 400, headers: NO_STORE });
        }
        envelope = { mode: "web", origin, state };
      } else if (mode === "desktop") {
        const port = Number(url.searchParams.get("port"));
        if (!isValidPort(port)) {
          return new Response("Invalid desktop callback port", { status: 400, headers: NO_STORE });
        }
        envelope = { mode: "desktop", port, state };
      } else if (mode === "android") {
        envelope = { mode: "android", state };
      } else {
        return new Response("Unknown sign-in mode", { status: 400, headers: NO_STORE });
      }

      const redirectUri = `${helperOrigin(request)}/api/drive/callback`;
      const target = new URL(authUrl);
      target.searchParams.set("client_id", config.clientId);
      target.searchParams.set("redirect_uri", redirectUri);
      target.searchParams.set("response_type", "code");
      target.searchParams.set("scope", DRIVE_SCOPE);
      target.searchParams.set("access_type", "offline");
      target.searchParams.set("prompt", "consent select_account");
      target.searchParams.set("code_challenge", challenge);
      target.searchParams.set("code_challenge_method", "S256");
      target.searchParams.set("state", toBase64Url(JSON.stringify(envelope)));
      return new Response(null, {
        status: 302,
        headers: { location: target.href, ...NO_STORE },
      });
    },

    callback(request: Request): Response {
      const url = new URL(request.url);
      const envelope = parseEnvelope(url.searchParams.get("state"));
      if (!envelope) {
        return htmlPage(
          "Sign-in cancelled",
          "<h1>Sign-in couldn't continue</h1><p>Return to The Lazy Inn and try again.</p>",
          400,
        );
      }
      const code = url.searchParams.get("code") ?? undefined;
      const error = url.searchParams.get("error") ?? undefined;
      const params = new URLSearchParams({ state: envelope.state });
      if (code) params.set("code", code);
      if (error) params.set("error", error);

      if (envelope.mode === "desktop") {
        return new Response(null, {
          status: 302,
          headers: {
            location: `http://127.0.0.1:${envelope.port}/callback?${params.toString()}`,
            ...NO_STORE,
          },
        });
      }

      if (envelope.mode === "android") {
        const deepLink = `${ANDROID_CALLBACK}?${params.toString()}`;
        return htmlPage(
          "Returning to The Lazy Inn",
          `<h1>Almost done</h1><p>Returning to The Lazy Inn now. If nothing happens, tap the button below.</p><a href="${escapeHtml(deepLink)}">Open The Lazy Inn</a><script>window.location.replace(${safeJson(deepLink)});</script>`,
        );
      }

      const payload = { type: "lazyinn-drive-auth", state: envelope.state, code, error };
      return htmlPage(
        "Returning to The Lazy Inn",
        `<h1>${error ? "Sign-in cancelled" : "Signed in"}</h1><p>You can close this window and return to The Lazy Inn.</p><script>if(window.opener){window.opener.postMessage(${safeJson(payload)},${safeJson(envelope.origin)});window.close();}</script>`,
      );
    },

    options(request: Request): Response {
      return new Response(null, { status: 204, headers: { ...NO_STORE, ...corsHeaders(request) } });
    },

    async token(request: Request): Promise<Response> {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonReply(request, 400, { error: "invalid_request" });
      }
      const form = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      if (body.grant === "code") {
        if (typeof body.code !== "string" || typeof body.code_verifier !== "string") {
          return jsonReply(request, 400, { error: "invalid_request" });
        }
        form.set("grant_type", "authorization_code");
        form.set("code", body.code);
        form.set("code_verifier", body.code_verifier);
        form.set("redirect_uri", `${helperOrigin(request)}/api/drive/callback`);
      } else if (body.grant === "refresh") {
        if (typeof body.refresh_token !== "string" || !body.refresh_token) {
          return jsonReply(request, 400, { error: "invalid_request" });
        }
        form.set("grant_type", "refresh_token");
        form.set("refresh_token", body.refresh_token);
      } else {
        return jsonReply(request, 400, { error: "unsupported_grant" });
      }

      let upstream: Response;
      try {
        upstream = await doFetch(tokenUrl, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
      } catch {
        return jsonReply(request, 502, { error: "upstream_unavailable" });
      }

      const data = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      if (!upstream.ok) {
        // A 401 with another reason is about this helper, not about the person's sign-in.
        if (data.error === "invalid_grant") {
          return jsonReply(request, 401, { error: "denied" });
        }
        return jsonReply(request, upstream.status === 429 ? 429 : 502, {
          error: typeof data.error === "string" ? data.error : "token_error",
        });
      }
      if (typeof data.access_token !== "string") {
        return jsonReply(request, 502, { error: "token_error" });
      }
      await count(body.grant);
      return jsonReply(request, 200, {
        access_token: data.access_token,
        expires_in: typeof data.expires_in === "number" ? data.expires_in : 3600,
        ...(typeof data.refresh_token === "string" && { refresh_token: data.refresh_token }),
      });
    },
  };
}
