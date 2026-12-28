import type { CapacitorHttp } from "@capacitor/core";
import type { StreamHttpPlugin } from "capacitor-stream-http";
import { fromBase64, toBase64 } from "../bytes.js";
import { PlatformError } from "../errors.js";
import type { Send } from "../page-bridge.js";

type StreamEvent = {
  id: string;
  status?: number;
  headers?: Record<string, string>;
  chunk?: string;
  error?: string;
};
type EventName = "response" | "chunk" | "end" | "error";
type Handler = (name: EventName, event: StreamEvent) => void;

const EVENTS: readonly EventName[] = ["response", "chunk", "end", "error"];
const NO_BODY = new Set([204, 205, 304]);

const aborted = () => new DOMException("The request was cancelled", "AbortError");

function networkError(message: string): PlatformError {
  return /redirect rejected/i.test(message)
    ? new PlatformError("REDIRECT_BLOCKED", "The server redirected the request, so it stopped")
    : new PlatformError("NETWORK_ERROR", message);
}

/** AI replies through `capacitor-stream-http`, piece by piece. Text only. */
export function createStreamSend(plugin: StreamHttpPlugin): Send {
  const handlers = new Map<string, Handler>();
  // The first events can arrive before `startStream` has told us the id they belong to.
  const early: [EventName, StreamEvent][] = [];
  let starting = 0;
  const listening = Promise.all(
    EVENTS.map((name) =>
      plugin.addListener(name as "chunk", (event: StreamEvent) => {
        const handler = handlers.get(event.id);
        if (handler) handler(name, event);
        else if (starting > 0) early.push([name, event]);
      }),
    ),
  );
  const stop = (id: string) => {
    handlers.delete(id);
    return plugin.cancelStream({ id });
  };
  globalThis.addEventListener?.("pagehide", () => {
    for (const id of handlers.keys()) void stop(id);
  });

  return async (url, request) => {
    if (request.body instanceof Uint8Array) throw new TypeError("Only text can be sent here");
    const { signal } = request;
    await listening;
    if (signal?.aborted) throw aborted();
    return new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const encoder = new TextEncoder();
      const fail = (error: unknown) => {
        if (controller) controller.error(error);
        else reject(error);
      };
      const attach = (id: string) => {
        const onAbort = () => {
          fail(aborted());
          void stop(id);
        };
        const done = () => {
          handlers.delete(id);
          signal?.removeEventListener("abort", onAbort);
        };
        handlers.set(id, (name, event) => {
          switch (name) {
            case "response": {
              const body = new ReadableStream<Uint8Array>({
                start(c) {
                  controller = c;
                },
                cancel() {
                  signal?.removeEventListener("abort", onAbort);
                  return stop(id);
                },
              });
              const status = event.status ?? 0;
              if (status < 200 || status > 599) {
                done();
                reject(networkError(`The server answered with an unknown status: ${status}`));
                return;
              }
              resolve(
                new Response(NO_BODY.has(status) ? null : body, { status, headers: event.headers }),
              );
              return;
            }
            case "chunk":
              controller?.enqueue(encoder.encode(event.chunk ?? ""));
              return;
            case "end":
              done();
              controller?.close();
              return;
            case "error":
              done();
              fail(networkError(event.error ?? "The connection failed"));
          }
        });
        signal?.addEventListener("abort", onAbort);
        if (signal?.aborted) onAbort();
        for (const [name, event] of early.filter(([, e]) => e.id === id)) {
          handlers.get(id)?.(name, event);
        }
      };

      starting += 1;
      plugin
        .startStream({
          url,
          method: request.method,
          headers: request.headers,
          body: request.body as string | undefined,
          redirect: request.redirect,
        })
        .then(({ id }) => attach(id))
        .catch((error: unknown) => fail(networkError((error as Error).message)))
        .finally(() => {
          starting -= 1;
          if (starting === 0) early.length = 0;
        });
    });
  };
}

/**
 * Addon requests through Capacitor's own HTTP plugin, which keeps binary replies whole. It parses
 * JSON itself, so JSON is written out again here. A running request can't be cancelled, only left.
 */
export function createAddonSend(http: typeof CapacitorHttp): Send {
  return async (url, request) => {
    const { signal, body } = request;
    if (signal?.aborted) throw aborted();
    const binary = body instanceof Uint8Array;
    const abandoned = new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(aborted()), { once: true });
    });
    const reply = http
      .request({
        url,
        method: request.method,
        headers: request.headers,
        data: binary ? toBase64(body) : body,
        ...(binary && { dataType: "file" as const }),
        responseType: "blob",
        disableRedirects: request.redirect === "error",
      })
      .catch((error: unknown) => {
        throw networkError((error as Error).message);
      });
    const { status, headers: raw, data } = await Promise.race([reply, abandoned]);
    if (request.redirect === "error" && status >= 300 && status < 400 && status !== 304) {
      throw networkError("redirect rejected");
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(raw as Record<string, string>)) {
      // The body is already decoded, and the status line arrives under the name "null".
      if (!/^(null|content-encoding|content-length|transfer-encoding)$/i.test(name)) {
        headers.set(name, value);
      }
    }
    const isJson = /json/i.test(headers.get("content-type") ?? "");
    let bytes: BodyInit | null;
    if (NO_BODY.has(status)) bytes = null;
    else if (typeof data !== "string") bytes = JSON.stringify(data);
    else bytes = status >= 400 || isJson ? data : fromBase64(data.replace(/\s/g, ""));
    return new Response(bytes, { status, headers });
  };
}

type ReplyEvent = { id: string } & (
  | { type: "head"; status: number; headers: Record<string, string> }
  | { type: "chunk"; bytes: string }
  | { type: "end" }
  | { type: "error"; message: string }
);

/** The app's own plugin: Android's built-in requests refuse PROPFIND and MKCOL. */
export type InnRequestPlugin = {
  request(options: {
    id: string;
    url: string;
    method: string;
    headers: Record<string, string>;
    /** Base64, both ways. */
    body?: string;
    followRedirects: boolean;
  }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  /** The reply comes as `reply` events, its body in base64 pieces. */
  stream?(options: {
    id: string;
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    followRedirects: boolean;
  }): Promise<void>;
  cancel(options: { id: string }): Promise<void>;
  openBrowser?(options: { url: string }): Promise<void>;
  addListener?(
    event: "reply",
    listener: (data: ReplyEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    event: "redirect",
    listener: (data: { url: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    event: "online" | "offline",
    listener: () => void,
  ): Promise<{ remove: () => Promise<void> }>;
};

/** Requests with bytes both ways, whose reply arrives piece by piece and can be cancelled. */
export function createBytesSend(plugin: InnRequestPlugin | undefined, whole: Send): Send {
  if (!plugin?.stream || !plugin.addListener) return whole;
  const handlers = new Map<string, (event: ReplyEvent) => void>();
  const listening = plugin.addListener("reply", (event) => handlers.get(event.id)?.(event));
  globalThis.addEventListener?.("pagehide", () => {
    for (const id of handlers.keys()) void plugin.cancel({ id });
  });

  return async (url, request) => {
    const { signal, body } = request;
    await listening;
    if (signal?.aborted) throw aborted();
    const id = crypto.randomUUID();
    return new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const finish = () => {
        handlers.delete(id);
        signal?.removeEventListener("abort", onAbort);
      };
      const fail = (error: unknown) => {
        finish();
        if (controller) controller.error(error);
        else reject(error);
      };
      const onAbort = () => {
        fail(aborted());
        void plugin.cancel({ id });
      };
      handlers.set(id, (event) => {
        if (event.type === "chunk") controller?.enqueue(fromBase64(event.bytes));
        else if (event.type === "error") fail(networkError(event.message));
        else if (event.type === "end") {
          finish();
          controller?.close();
        } else {
          const { status, headers } = event;
          const isRedirect = [301, 302, 303, 307, 308].includes(status);
          if (status < 200 || status > 599 || (isRedirect && request.redirect === "error")) {
            void plugin.cancel({ id });
            fail(networkError(isRedirect ? "redirect rejected" : `Unknown status: ${status}`));
            return;
          }
          const pieces = new ReadableStream<Uint8Array>({
            start(c) {
              controller = c;
            },
            cancel() {
              finish();
              return plugin.cancel({ id });
            },
          });
          resolve(new Response(NO_BODY.has(status) ? null : pieces, { status, headers }));
        }
      });
      signal?.addEventListener("abort", onAbort);
      plugin
        .stream?.({
          id,
          url,
          method: request.method,
          headers: request.headers,
          ...(body !== undefined && {
            body: toBase64(typeof body === "string" ? new TextEncoder().encode(body) : body),
          }),
          followRedirects: request.redirect === "follow",
        })
        .catch((error: unknown) => {
          if (handlers.has(id)) fail(networkError((error as Error).message));
        });
    });
  };
}

export function createStorageSend(plugin: InnRequestPlugin | undefined): Send {
  return async (url, request) => {
    if (!plugin) throw new PlatformError("NETWORK_ERROR", "This build can't reach storage");
    const { signal, body } = request;
    if (signal?.aborted) throw aborted();
    const id = crypto.randomUUID();
    const onAbort = () => void plugin.cancel({ id });
    signal?.addEventListener("abort", onAbort);
    try {
      const reply = await plugin.request({
        id,
        url,
        method: request.method,
        headers: request.headers,
        ...(body !== undefined && {
          body: toBase64(typeof body === "string" ? new TextEncoder().encode(body) : body),
        }),
        followRedirects: request.redirect === "follow",
      });
      if (request.redirect === "error" && [301, 302, 303, 307, 308].includes(reply.status)) {
        throw networkError("redirect rejected");
      }
      const isEmpty = NO_BODY.has(reply.status) || reply.status === 304;
      return new Response(isEmpty ? null : fromBase64(reply.body), {
        status: reply.status,
        headers: reply.headers,
      });
    } catch (error) {
      if (signal?.aborted) throw aborted();
      if (error instanceof PlatformError) throw error;
      throw networkError((error as Error).message);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  };
}
