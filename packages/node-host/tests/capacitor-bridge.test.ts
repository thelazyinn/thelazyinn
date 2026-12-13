import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AddonFetchRequest,
  type PlatformBridge,
  PlatformError,
  type StreamFetchRequest,
} from "@thelazyinn/platform";
import {
  createCapacitorPlatform,
  decodeFromBridge,
  encodeForBridge,
  type InnPlugin,
} from "@thelazyinn/platform/capacitor";
import { afterEach, describe, expect, it } from "vitest";
import { createNodePlatform } from "../src/index.js";

type Listener = (data: Record<string, unknown>) => void;

/**
 * Stands in for the Android plugin: it speaks the same channels, sends everything through JSON as
 * the Capacitor bridge does, and rejects with `{ code, message }` as Capacitor's `call.reject` does.
 */
function fakePlugin(native: PlatformBridge) {
  const listeners = new Map<string, Listener[]>();
  const emit = (event: string, data: unknown) => {
    const plain = JSON.parse(JSON.stringify(encodeForBridge(data))) as Record<string, unknown>;
    for (const listener of listeners.get(event) ?? []) listener(plain);
  };
  const live = new Map<string, AbortController>();
  const keeps = new Set<number>();
  const saved: { name: string; bytes: Uint8Array }[] = [];
  const started = { count: 0 };

  async function handle(channel: string, args: unknown[]): Promise<unknown> {
    const [op, ...rest] = args as [string, ...unknown[]];
    switch (channel) {
      case "db":
        return (native.db as unknown as Record<string, (...a: unknown[]) => unknown>)[op]?.(
          ...rest,
        );
      case "files":
        if (op === "put") return native.files.put(new Blob([rest[0] as Uint8Array<ArrayBuffer>]));
        if (op === "get") {
          const blob = await native.files.get(rest[0] as string);
          return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
        }
        return (native.files as unknown as Record<string, (...a: unknown[]) => unknown>)[op]?.(
          ...rest,
        );
      case "vault":
        return (native.vault as unknown as Record<string, (...a: unknown[]) => unknown>)[op]?.(
          ...rest,
        );
      case "fetch:start": {
        const request = args[0] as Record<string, unknown> & { id: string; kind: string };
        const controller = new AbortController();
        live.set(request.id, controller);
        void (async () => {
          try {
            const { id: _id, kind, ...rest } = request;
            const withSignal = { ...rest, signal: controller.signal };
            const response =
              kind === "stream"
                ? await native.streamFetch(withSignal as unknown as StreamFetchRequest)
                : await native.addonFetch(withSignal as unknown as AddonFetchRequest);
            emit("fetch", {
              id: request.id,
              type: "head",
              status: response.status,
              statusText: response.statusText,
              headers: [...response.headers.entries()],
            });
            const reader = response.body?.getReader();
            for (;;) {
              const part = await reader?.read();
              if (!part || part.done) break;
              emit("fetch", { id: request.id, type: "chunk", bytes: part.value });
            }
            emit("fetch", { id: request.id, type: "end" });
          } catch (error) {
            const e = error as { code?: string; name: string; message: string };
            emit("fetch", {
              id: request.id,
              type: "error",
              error: { code: e.code, name: e.name, message: e.message },
            });
          } finally {
            live.delete(request.id);
          }
        })();
        return undefined;
      }
      case "fetch:abort":
        live.get(args[0] as string)?.abort();
        return undefined;
      case "keepRunning":
        if (op === "start") {
          const id = keeps.size + 1;
          keeps.add(id);
          return id;
        }
        keeps.delete(rest[0] as number);
        return undefined;
      case "saveFile":
        saved.push({ name: op, bytes: rest[0] as Uint8Array });
        return "saved";
      case "localNetwork":
        return new URL(op).hostname.startsWith("192.168.") ? "granted" : "not-needed";
      case "freeSpace":
        return 1234;
      case "pageStarted":
        for (const controller of live.values()) controller.abort();
        keeps.clear();
        started.count += 1;
        return undefined;
      default:
        throw new PlatformError("DB_ERROR", `Unknown channel ${channel}`);
    }
  }

  const plugin: InnPlugin = {
    async call({ channel, args }) {
      const plainArgs = decodeFromBridge(JSON.parse(JSON.stringify(args))) as unknown[];
      try {
        const value = await handle(channel, plainArgs);
        return JSON.parse(JSON.stringify({ value: encodeForBridge(value) ?? null }));
      } catch (error) {
        const e = error as { code?: string; message: string };
        throw Object.assign(new Error(e.message), { code: e.code });
      }
    },
    async addListener(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return { remove: async () => {} };
    },
  };
  return { plugin, keeps, saved, live, started };
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function serve(handler: Parameters<typeof createServer>[1]): Promise<string> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

describe("Android bridge in the page", () => {
  const make = () => {
    const native = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-cap-")));
    const fake = fakePlugin(native);
    return { app: createCapacitorPlatform(fake.plugin), ...fake };
  };

  it("keeps every byte value intact across the bridge", () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 7) % 256);
    const round = decodeFromBridge(
      JSON.parse(JSON.stringify(encodeForBridge({ a: [bytes], b: "x" }))),
    ) as { a: Uint8Array[]; b: string };
    expect(round.b).toBe("x");
    expect(round.a[0]).toEqual(bytes);
  });

  it("runs the database, files and vault through the channels", async () => {
    const { app } = make();
    expect(app.target).toBe("capacitor");
    await app.db.open();
    await app.db.batch("main", [
      { sql: "CREATE TABLE t (x INTEGER PRIMARY KEY, y TEXT) STRICT" },
      { sql: "INSERT INTO t VALUES (?, ?)", params: [1, null] },
    ]);
    expect(await app.db.query("main", "SELECT * FROM t")).toEqual([{ x: 1, y: null }]);

    const bytes = new Uint8Array(256).map((_, i) => i);
    const hash = await app.files.put(new Blob([bytes]));
    const back = await app.files.get(hash);
    expect(new Uint8Array(await (back as Blob).arrayBuffer())).toEqual(bytes);
    expect(await app.files.get("0".repeat(64))).toBeUndefined();

    await app.vault.saveSecret("c1", {
      secret: "k",
      origin: "https://api.example.com",
      headerName: "Authorization",
    });
    expect(await app.vault.hasSecret("c1")).toBe(true);
  });

  it("keeps error codes from native code", async () => {
    const { app } = make();
    await app.db.open();
    const error = await app.db.query("main", "ATTACH 'x' AS y").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlatformError);
    expect((error as PlatformError).code).toBe("DB_ERROR");
    const empty = await app.vault.setPassphrase("").catch((e: unknown) => e);
    expect((empty as PlatformError).code).toBe("WRONG_PASSPHRASE");
  });

  it("streams a reply in pieces and cancels it", async () => {
    const { app, live } = make();
    let release: () => void = () => {};
    const url = await serve((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      release = () => res.end("data: two\n\n");
      if (req.url === "/stall") return;
      release();
    });
    const response = await app.streamFetch({ url: `${url}/`, method: "POST", body: "{}" });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toBe("data: one\n\ndata: two\n\n");

    const controller = new AbortController();
    const stalled = await app.streamFetch({ url: `${url}/stall`, signal: controller.signal });
    const reader = stalled.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("data: one\n\n");
    controller.abort();
    await expect(reader?.read()).rejects.toThrow(/cancelled/);
    await expect.poll(() => live.size).toBe(0);
    release();
  });

  it("reports refused addresses with their code", async () => {
    const { app } = make();
    const error = await app
      .streamFetch({ url: "http://example.com/v1/chat" })
      .catch((e: unknown) => e);
    expect((error as PlatformError).code).toBe("INSECURE_ADDRESS");
  });

  it("asks native code about the home network and keeps the app awake", async () => {
    const { app, keeps, saved, started } = make();
    await expect.poll(() => started.count).toBe(1);
    expect(await app.localNetwork("http://192.168.1.5:8080")).toBe("granted");
    const stop = await app.keepRunning();
    expect(keeps.size).toBe(1);
    await stop();
    expect(keeps.size).toBe(0);
    expect(await app.saveFile({ name: "a.zip", content: new Blob(["hi"]) })).toBe("saved");
    expect(new TextDecoder().decode(saved[0]?.bytes)).toBe("hi");
    expect(await app.freeSpace()).toBe(1234);
  });
});
