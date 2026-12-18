import { PlatformError } from "./errors.js";
import { classifyHost, classifyIp } from "./net.js";

export const ADDON_RESPONSE_LIMIT = 25 * 1024 * 1024;
export const BYTES_RESPONSE_LIMIT = 40 * 1024 * 1024;
export const STORAGE_RESPONSE_LIMIT = 64 * 1024 * 1024;
export const ADDON_PARALLEL_LIMIT = 6;

/**
 * An allowed entry is either a host name (`api.example.com`, https only) or the exact origin of a
 * server the user typed (`http://192.168.1.5:8080`), which may be plain http at home.
 */
export function checkAddonUrl(url: string, allowed: readonly string[]): { isUserServer: boolean } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new PlatformError("NETWORK_ERROR", `Not a valid address: ${url}`, { cause });
  }
  if (
    allowed.some((entry) => entry.includes("://") && entry.replace(/\/$/, "") === parsed.origin)
  ) {
    return { isUserServer: true };
  }
  if (parsed.protocol !== "https:") {
    throw new PlatformError("INSECURE_ADDRESS", `Addons may only use https: ${parsed.origin}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowed.some((entry) => !entry.includes("://") && entry.toLowerCase() === host)) {
    throw new PlatformError("ORIGIN_MISMATCH", `This addon is not allowed to reach ${host}`);
  }
  if (classifyHost(host) !== "public") {
    throw new PlatformError(
      "INSECURE_ADDRESS",
      `Addons can't reach this device or the home network: ${host}`,
    );
  }
  return { isUserServer: false };
}

/** After name lookup: an approved public host must not lead to a home or local address. */
export function checkAddonResolvedAddress(address: string, isUserServer: boolean): void {
  if (isUserServer) return;
  if ((classifyIp(address) ?? "public") !== "public") {
    throw new PlatformError(
      "INSECURE_ADDRESS",
      `This address leads to the home network, which addons can't reach: ${address}`,
    );
  }
}

/**
 * Headers the connection itself depends on. An addon that could set them might end its request
 * early and hide a second one behind it, or reach another site on the same server.
 */
const CONNECTION_HEADERS = new Set([
  "connection",
  "content-length",
  "cookie",
  "expect",
  "host",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** The headers an addon may really send. */
export function addonHeaders(headers: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.trim().toLowerCase();
      return !CONNECTION_HEADERS.has(lower) && !lower.startsWith("proxy-");
    }),
  );
}

/** Limits a response body to `limit` bytes, failing the stream past it. */
export function limitBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): ReadableStream<Uint8Array> | null {
  if (!body) return null;
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > limit) {
          controller.error(
            new PlatformError(
              "NETWORK_ERROR",
              `The response is larger than ${Math.round(limit / 1024 ** 2)} MB`,
            ),
          );
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/** A per-addon limit on requests running at once. */
export class ParallelLimit {
  private running = new Map<string, number>();
  private waiting = new Map<string, (() => void)[]>();

  /** A finished request hands its place straight to the next waiting one. */
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const count = this.running.get(key) ?? 0;
    if (count >= ADDON_PARALLEL_LIMIT) {
      await new Promise<void>((resolve) => {
        const list = this.waiting.get(key) ?? [];
        list.push(resolve);
        this.waiting.set(key, list);
      });
    } else {
      this.running.set(key, count + 1);
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.get(key)?.shift();
      if (next) next();
      else this.running.set(key, (this.running.get(key) ?? 1) - 1);
    }
  }
}

/** Statuses a `Response` can't be built with a body for, though a fetched one may carry a stream. */
const BODYLESS = new Set([101, 103, 204, 205, 304]);

export function limitResponse(response: Response, limit: number): Response {
  const body = BODYLESS.has(response.status) ? null : limitBody(response.body, limit);
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
