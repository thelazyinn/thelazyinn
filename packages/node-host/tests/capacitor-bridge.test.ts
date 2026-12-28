import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlatformError } from "@thelazyinn/platform";
import { createCapacitorPlatform } from "@thelazyinn/platform/capacitor";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeCapacitor } from "./fake-capacitor.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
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

const code = (task: Promise<unknown>) =>
  task.then(
    () => "no error",
    (error: PlatformError) => error.code ?? error.name,
  );

describe("Android bridge", () => {
  const make = (dir = mkdtempSync(join(tmpdir(), "lazyinn-cap-"))) => {
    const fake = fakeCapacitor(dir);
    return { app: createCapacitorPlatform(fake.plugins), dir, ...fake };
  };

  it("opens again after the page reloads and leaves its old connections behind", async () => {
    const { app, plugins } = make();
    await app.db.open();
    await app.db.batch("main", [
      { sql: "CREATE TABLE t (x INTEGER PRIMARY KEY, y TEXT) STRICT" },
      { sql: "INSERT INTO t VALUES (?, ?)", params: [1, null] },
    ]);
    const reloaded = createCapacitorPlatform(plugins);
    await reloaded.db.open();
    expect(await reloaded.db.query("main", "SELECT * FROM t")).toEqual([{ x: 1, y: null }]);
  });

  it("keeps every byte of a large file", async () => {
    const { app } = make();
    const bytes = new Uint8Array(2_000_000).map((_, i) => (i * 7) % 256);
    const hash = await app.files.put(new Blob([bytes]));
    const back = new Uint8Array(await ((await app.files.get(hash)) as Blob).arrayBuffer());
    expect(Buffer.compare(back, bytes)).toBe(0);
    expect((await app.files.list()).map((f) => [f.hash, f.bytes])).toEqual([[hash, bytes.length]]);
    await app.files.delete(hash);
    await app.files.delete(hash);
    expect(await app.files.get(hash)).toBeUndefined();
    await expect(app.files.get("../../vault/vault.key")).rejects.toThrow();
  });

  it("keeps keys encrypted on disk and sends them only to their own server", async () => {
    const { app, dir } = make();
    const seen: (string | undefined)[] = [];
    const url = await serve((req, res) => {
      seen.push(req.headers.authorization);
      if (req.url === "/away") res.writeHead(302, { location: "/elsewhere" });
      res.end("ok");
    });
    await app.vault.saveSecret("c1", {
      secret: "sk-SUPERSECRET",
      origin: url,
      headerName: "Authorization",
      headerPrefix: "Bearer ",
    });
    expect(readFileSync(join(dir, "DATA/vault/vault.json"), "utf8")).not.toContain("SUPERSECRET");
    const send = (to: string) => app.streamFetch({ url: to, connectionId: "c1" });
    expect(await (await send(`${url}/`)).text()).toBe("ok");
    expect(await code(send("http://127.0.0.2:1/"))).toBe("ORIGIN_MISMATCH");
    expect(await code(send(`${url}/away`))).toBe("REDIRECT_BLOCKED");
    expect(await code(app.streamFetch({ url: "http://example.com/" }))).toBe("INSECURE_ADDRESS");
    expect(seen).toEqual(["Bearer sk-SUPERSECRET", "Bearer sk-SUPERSECRET"]);
  });

  it("streams a reply in pieces and cancels it", async () => {
    const { app, live } = make();
    const url = await serve((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: é one\n\n");
      if (req.url !== "/stall") res.end("data: two\n\n");
    });
    const response = await app.streamFetch({ url: `${url}/`, method: "POST", body: "{}" });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toBe("data: é one\n\ndata: two\n\n");

    const controller = new AbortController();
    const stalled = await app.streamFetch({ url: `${url}/stall`, signal: controller.signal });
    const reader = stalled.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("data: é one\n\n");
    controller.abort();
    await expect(reader?.read()).rejects.toThrow(/cancelled/);
    expect(live.size).toBe(0);
  });

  it("gives addons whole pictures and JSON, and stops at a redirect", async () => {
    const { app } = make();
    const picture = new Uint8Array(1000).map((_, i) => i % 256);
    const url = await serve((req, res) => {
      if (req.url === "/json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"a":1}');
      } else if (req.url === "/away") {
        res.writeHead(302, { location: "/json" });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(picture);
      }
    });
    const ask = (path: string) =>
      app.addonFetch({ addonId: "a", url: `${url}${path}`, allowed: [url] });
    const bytes = new Uint8Array(await (await ask("/picture")).arrayBuffer());
    expect(bytes).toEqual(picture);
    expect(await (await ask("/json")).json()).toEqual({ a: 1 });
    expect(await code(ask("/away"))).toBe("REDIRECT_BLOCKED");
  });

  it("hands over sound while it arrives, and stops when asked", async () => {
    const { app, live } = make();
    const url = await serve((req, res) => {
      if (req.url === "/away") res.writeHead(302, { location: "/" });
      else res.writeHead(200, { "content-type": "audio/pcm" });
      res.write(Buffer.from([0, 128, 255]));
      if (req.url === "/away") res.end();
    });
    await app.vault.saveSecret("c1", { secret: "k", origin: url, headerName: "xi-api-key" });
    const controller = new AbortController();
    const response = await app.streamFetch({ url, bytes: true, signal: controller.signal });
    const reader = response.body?.getReader();
    expect((await reader?.read())?.value).toEqual(new Uint8Array([0, 128, 255]));
    controller.abort();
    await expect(reader?.read()).rejects.toThrow(/cancelled/);
    expect(live.size).toBe(0);
    expect(
      await code(app.streamFetch({ url: `${url}/away`, connectionId: "c1", bytes: true })),
    ).toBe("REDIRECT_BLOCKED");
  });

  it("sends bytes and keeps binary replies whole through the bytes route", async () => {
    const { app } = make();
    const every = new Uint8Array(256).map((_, i) => i);
    const received: Buffer[] = [];
    const url = await serve((req, res) => {
      req.on("data", (chunk: Buffer) => received.push(chunk));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(every);
      });
    });
    const response = await app.streamFetch({
      url,
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: every,
      bytes: true,
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(every);
    expect(new Uint8Array(Buffer.concat(received))).toEqual(every);
  });

  it("holds the phone awake until the last reply ends, and asks before notifying", async () => {
    const { app, service, shown } = make();
    const first = await app.keepRunning();
    const second = await app.keepRunning();
    await first();
    await first();
    expect(service).toEqual(["start"]);
    await second();
    expect(service).toEqual(["start", "stop"]);

    await app.notify({ title: "hidden" });
    expect(await app.notifications()).toBe("unknown");
    expect(await app.notifications({ ask: true })).toBe("granted");
    await app.notify({ title: "Ready" });
    expect(shown).toEqual(["Ready"]);
  });

  it("sends the story of a tapped notification to the page", async () => {
    const { app, extras, tapped } = make();
    await app.notifications({ ask: true });
    await app.notify({ title: "Ready", chatId: "chat-1" });
    expect(extras).toEqual([{ chatId: "chat-1" }]);
    const opened: string[] = [];
    const stop = app.onNotificationOpened((id) => opened.push(id));
    tapped[0]?.({ notification: { extra: extras[0] } });
    tapped[0]?.({ notification: { extra: {} } });
    expect(opened).toEqual(["chat-1"]);
    stop();
    await vi.waitFor(() => expect(tapped).toHaveLength(0));
  });

  it("saves an exported file under Documents", async () => {
    const { app, dir } = make();
    expect(await app.saveFile({ name: "a.zip", content: new Blob(["hi"]) })).toBe("saved");
    expect(readFileSync(join(dir, "DOCUMENTS/The Lazy Inn/a.zip"), "utf8")).toBe("hi");
  });
});
