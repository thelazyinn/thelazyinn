import { classifyHost } from "@thelazyinn/platform";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { JobContext } from "./types.js";

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A number that is zero or more, also when it is written as text. */
export const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
};

export const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((one): one is string => typeof one === "string") : [];

/** The readable part of an error body, without anything that looks like a key. */
export function cleanProviderText(text: string): string {
  let said = text;
  // Some services wrap one error in the text of another.
  for (let depth = 0; depth < 3; depth += 1) {
    const json = /[[{][\s\S]*[\]}]/.exec(said)?.[0];
    if (!json) break;
    try {
      let at: unknown = JSON.parse(json);
      if (Array.isArray(at)) at = at[0];
      if (isRecord(at) && "error" in at) at = at.error;
      const inner = isRecord(at) ? at.message : at;
      if (typeof inner !== "string" || inner === said) break;
      said = inner;
    } catch {
      break;
    }
  }
  return said
    .replace(/\b(sk|key|AIza|AQ|gsk|xai)[-_.][\w.-]{8,}|\bAIza[\w-]{10,}/g, "(key)")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function httpError(status: number, text: string): EngineError {
  const providerMessage = cleanProviderText(text) || undefined;
  const make = (code: ConstructorParameters<typeof EngineError>[0], message: string) =>
    new EngineError(code, message, { providerMessage, details: { status } });
  if (status === 401 || status === 403 || /api[ _]key not valid/i.test(text)) {
    return make("KEY_REFUSED", "The service refused the key");
  }
  if (status === 402) return make("NO_CREDIT", "The account has no credit left");
  if (status === 404) return make("MODEL_NOT_FOUND", "The service doesn't know this model");
  if (status === 429) {
    return /quota|credit|billing/i.test(text)
      ? make("NO_CREDIT", "The account's limit is used up")
      : make("RATE_LIMITED", "The service is asking to slow down");
  }
  return make("PROVIDER_ERROR", `The service answered with an error (${status})`);
}

/** Whether the service turned the request down, so nothing was done and nothing is owed. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof EngineError && typeof error.details?.status === "number";

export const baseOf = (ctx: Pick<JobContext, "connection">): string =>
  ctx.connection.baseUrl.replace(/\/+$/, "");

/** One request for a job, a plain read without a body. The device layer adds the key. */
export async function send(
  ctx: JobContext,
  url: string,
  headers: Record<string, string>,
  body?: string | Uint8Array,
): Promise<Response> {
  let response: Response;
  try {
    response = await ctx.platform.streamFetch({
      url,
      connectionId: ctx.connection.usesKey ? ctx.connection.id : undefined,
      method: body === undefined ? "GET" : "POST",
      headers,
      body,
      bytes: true,
      signal: ctx.signal,
    });
  } catch (error) {
    if (ctx.signal.aborted || (error as Error).name === "AbortError") throw error;
    throw toEngineError(error);
  }
  if (!response.ok) throw httpError(response.status, await response.text());
  return response;
}

export async function sendJson(
  ctx: JobContext,
  url: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  return readJson(
    await send(
      ctx,
      url,
      { "content-type": "application/json", accept: "application/json" },
      JSON.stringify(body),
    ),
  );
}

/** A form packed into bytes, because the device layer sends nothing else. */
export async function sendForm(
  ctx: JobContext,
  url: string,
  form: FormData,
): Promise<Record<string, unknown>> {
  const packed = new Response(form);
  const type = packed.headers.get("content-type");
  const body = new Uint8Array(await packed.arrayBuffer());
  return readJson(await send(ctx, url, type ? { "content-type": type } : {}, body));
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = JSON.parse(await response.text());
    if (isRecord(body)) return body;
  } catch {
    // reported below
  }
  throw new EngineError("PROVIDER_ERROR", "The service gave an answer the app can't read");
}

const MOST_BYTES = 40 * 1024 * 1024;

/** The whole answer as a file, given up once it is larger than any picture needs to be. */
export async function fileIn(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
    size += next.value.length;
    if (size > MOST_BYTES) {
      await reader?.cancel();
      throw new EngineError("PROVIDER_ERROR", "The service sent a file that is too large");
    }
    parts.push(new Uint8Array(next.value));
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** A file a service points to: https only, and only a public host unless the service is local. */
export async function download(ctx: JobContext, address: string): Promise<Uint8Array<ArrayBuffer>> {
  let url: URL;
  try {
    url = new URL(address);
  } catch (cause) {
    throw new EngineError("PROVIDER_ERROR", "The service gave an address that isn't valid", {
      cause,
    });
  }
  const isLocal = classifyHost(new URL(ctx.connection.baseUrl).hostname) !== "public";
  const isPublic = classifyHost(url.hostname) === "public";
  const secure = url.protocol === "https:" || (isLocal && url.protocol === "http:");
  if (!secure || (!isPublic && !isLocal)) {
    throw new EngineError(
      "INSECURE_ADDRESS",
      "The service pointed to an address that isn't safe to open",
    );
  }
  let response: Response;
  try {
    response = await ctx.platform.streamFetch({
      url: url.href,
      method: "GET",
      bytes: true,
      signal: ctx.signal,
    });
  } catch (error) {
    if (ctx.signal.aborted || (error as Error).name === "AbortError") throw error;
    throw toEngineError(error);
  }
  if (!response.ok) throw httpError(response.status, await response.text());
  return fileIn(response);
}
