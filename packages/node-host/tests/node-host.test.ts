import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createRawServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyIp, DbHostCore, ParallelLimit, PlatformError } from "@thelazyinn/platform";
import { createCapacitorDbFiles } from "@thelazyinn/platform/capacitor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeDbHost, createNodePlatform, nodeFileStore, nodeVault } from "../src/index.js";
import { fakeCapacitor } from "./fake-capacitor.js";

const tempDir = () => mkdtempSync(join(tmpdir(), "lazyinn-node-host-"));

async function expectCode(promise: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof promise === "function" ? promise() : promise);
  } catch (error) {
    expect(error).toBeInstanceOf(PlatformError);
    expect((error as PlatformError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but it succeeded`);
}

describe.each([
  ["desktop", createNodeDbHost, (dir: string) => dir],
  [
    "Android",
    (dir: string) => {
      const { plugins } = fakeCapacitor(dir);
      return new DbHostCore(createCapacitorDbFiles(plugins.sqlite, plugins.filesystem));
    },
    (dir: string) => join(dir, "databases"),
  ],
])("database host: %s", (_name, createHost, folder) => {
  const dbFiles = (dir: string) =>
    readdirSync(folder(dir)).filter((f) => /\.(sqlite3|db)$/.test(f));

  it("commits a batch completely or not at all", async () => {
    const host = createHost(tempDir());
    await host.open();
    await host.batch("main", [
      { sql: "CREATE TABLE t (x INTEGER PRIMARY KEY, y TEXT NOT NULL) STRICT" },
    ]);
    await expect(
      host.batch("main", [
        { sql: "INSERT INTO t VALUES (1, 'a')" },
        { sql: "INSERT INTO t VALUES (2, NULL)" },
      ]),
    ).rejects.toThrow(PlatformError);
    expect(await host.query("main", "SELECT count(*) AS n FROM t")).toEqual([{ n: 0 }]);
    await host.batch("main", [{ sql: "INSERT INTO t VALUES (?, ?)", params: [1, "a"] }]);
    await host.batch("main", [{ sql: "INSERT INTO t VALUES (?, ?)", params: [2, "b"] }]);
    expect(await host.query("main", "SELECT y FROM t ORDER BY x")).toEqual([
      { y: "a" },
      { y: "b" },
    ]);
  });

  it("refuses writes through query", async () => {
    const host = createHost(tempDir());
    await host.open();
    await host.batch("main", [{ sql: "CREATE TABLE t (x INTEGER)" }]);
    await expect(host.query("main", "INSERT INTO t VALUES (1)")).rejects.toThrow(PlatformError);
    await host.batch("main", [{ sql: "INSERT INTO t VALUES (1)" }]);
    expect(await host.query("main", "SELECT count(*) AS n FROM t")).toEqual([{ n: 1 }]);
  });

  it("enforces links on main but not on work", async () => {
    const host = createHost(tempDir());
    await host.open();
    const schema = [
      { sql: "CREATE TABLE p (id TEXT PRIMARY KEY)" },
      { sql: "CREATE TABLE c (id TEXT PRIMARY KEY, p TEXT REFERENCES p(id))" },
    ];
    await host.batch("main", schema);
    await expect(
      host.batch("main", [{ sql: "INSERT INTO c VALUES ('c', 'missing')" }]),
    ).rejects.toThrow();
    await host.createWork("empty");
    await host.batch("work", schema);
    await host.batch("work", [{ sql: "INSERT INTO c VALUES ('c', 'missing')" }]);
    await expect(host.promoteWork("migration")).rejects.toThrow(/broken links/);
    await host.batch("work", [{ sql: "INSERT INTO p VALUES ('missing')" }]);
    await host.promoteWork("migration");
    expect(await host.query("main", "SELECT id FROM c")).toEqual([{ id: "c" }]);
  });

  it("keeps the old database as a safety copy and survives reopening", async () => {
    const dir = tempDir();
    const host = createHost(dir);
    await host.open();
    await host.createWork("empty");
    await host.batch("work", [
      { sql: "CREATE TABLE t (v TEXT)" },
      { sql: "INSERT INTO t VALUES ('one')" },
    ]);
    await host.promoteWork("setup");
    expect(await host.listSafetyCopies()).toEqual([]);
    await host.createWork("main");
    await host.batch("work", [{ sql: "UPDATE t SET v = 'two'" }]);
    await host.promoteWork("migration");
    const copies = await host.listSafetyCopies();
    expect(copies).toHaveLength(1);
    expect(copies[0]?.reason).toBe("migration");
    await host.close();

    const again = createHost(dir);
    await again.open();
    expect(await again.query("main", "SELECT v FROM t")).toEqual([{ v: "two" }]);
    await again.restoreSafetyCopy(copies[0]?.id ?? "");
    expect(await again.query("main", "SELECT v FROM t")).toEqual([{ v: "one" }]);
    expect((await again.listSafetyCopies()).map((c) => c.reason)).toEqual(["replaced"]);
    await again.close();
  });

  it("removes a work copy and stray files left by a crash", async () => {
    const dir = tempDir();
    const host = createHost(dir);
    await host.open();
    await host.createWork("main");
    await host.batch("work", [{ sql: "CREATE TABLE half (x)" }]);
    // No close: the process "crashes" with a work copy open.
    const before = dbFiles(dir);
    expect(before).toHaveLength(3);
    const again = createHost(dir);
    await again.open();
    const after = dbFiles(dir);
    expect(after).toHaveLength(2);
    expect(
      await again.query("main", "SELECT count(*) AS n FROM sqlite_schema WHERE name = 'half'"),
    ).toEqual([{ n: 0 }]);
  });

  it("copies main into work as one consistent moment, leaving main untouched until promoted", async () => {
    const host = createHost(tempDir());
    await host.open();
    await host.batch("main", [
      { sql: "CREATE TABLE t (v INTEGER)" },
      { sql: "INSERT INTO t VALUES (1)" },
    ]);
    await host.createWork("main");
    await host.batch("main", [{ sql: "INSERT INTO t VALUES (2)" }]);
    await host.batch("work", [{ sql: "INSERT INTO t VALUES (3)" }]);
    expect(await host.query("work", "SELECT v FROM t ORDER BY v")).toEqual([{ v: 1 }, { v: 3 }]);
    expect(await host.query("main", "SELECT v FROM t ORDER BY v")).toEqual([{ v: 1 }, { v: 2 }]);
    await host.discardWork();
    await expect(host.query("work", "SELECT 1")).rejects.toThrow(/no work database/);
  });

  it("erases deleted text from the files when asked", async () => {
    const dir = tempDir();
    const host = createHost(dir);
    await host.open();
    await host.batch("main", [
      { sql: "CREATE TABLE m (t TEXT)" },
      { sql: "INSERT INTO m VALUES ('SECRET-ZEPHYR-TEXT')" },
    ]);
    await host.batch("main", [{ sql: "DELETE FROM m" }], { erase: true });
    for (const name of readdirSync(folder(dir))) {
      expect(readFileSync(join(folder(dir), name)).includes("SECRET-ZEPHYR-TEXT")).toBe(false);
    }
  });

  it("handles repeated statements, errors, schema changes, and cache eviction cleanly", async () => {
    const host = createHost(tempDir());
    await host.open();
    await host.batch("main", [{ sql: "CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)" }]);
    const insert = "INSERT INTO items (id, label) VALUES (?, ?)";
    await host.batch("main", [{ sql: insert, params: [1, "first"] }]);
    // Trigger an error on a cached statement, then reuse it.
    await expect(host.batch("main", [{ sql: insert, params: [1, "dup"] }])).rejects.toThrow(
      PlatformError,
    );
    await host.batch("main", [{ sql: insert, params: [2, "second"] }]);
    expect(await host.query("main", "SELECT label FROM items WHERE id = ?", [2])).toEqual([
      { label: "second" },
    ]);
    // Exceed the statement cache capacity (256) with distinct SQL queries.
    for (let i = 0; i < 270; i += 1) {
      const rows = await host.query("main", `SELECT ${i} AS n`);
      expect(rows).toEqual([{ n: i }]);
    }
    // Schema change followed by reusing an earlier query.
    await host.batch("main", [{ sql: "ALTER TABLE items ADD COLUMN extra TEXT" }]);
    expect(await host.query("main", "SELECT label FROM items WHERE id = ?", [1])).toEqual([
      { label: "first" },
    ]);
    await host.close();
  });
});

describe("file store", () => {
  it("stores by hash and lists what is there", async () => {
    const store = nodeFileStore(tempDir());
    const hash = await store.put(new Blob(["hello"]));
    expect(hash).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    expect(await (await store.get(hash))?.text()).toBe("hello");
    expect((await store.list()).map((f) => f.hash)).toEqual([hash]);
    await store.delete(hash);
    expect(await store.get(hash)).toBeUndefined();
    await expect(store.get("../../etc/passwd")).rejects.toThrow();
  });
});

describe("vault", () => {
  it("never stores a key in plain text and asks for a passphrase once set", async () => {
    const dir = tempDir();
    const vault = nodeVault(dir);
    const key = {
      secret: "sk-SUPERSECRET",
      origin: "https://api.example.com",
      headerName: "Authorization",
      headerPrefix: "Bearer ",
    };
    await vault.saveSecret("c1", key);
    expect(readFileSync(join(dir, "vault.json"), "utf8")).not.toContain("SUPERSECRET");
    expect(await vault.status()).toBe("no-passphrase");
    await vault.setPassphrase("correct horse");
    expect(readdirSync(dir)).not.toContain("vault.key");

    const reopened = nodeVault(dir);
    expect(await reopened.status()).toBe("locked");
    expect(await reopened.hasSecret("c1")).toBe(true);
    await expectCode(reopened.readKey("c1"), "VAULT_LOCKED");
    await expectCode(reopened.unlock("wrong"), "WRONG_PASSPHRASE");
    await reopened.unlock("correct horse");
    expect((await reopened.readKey("c1")).secret).toBe("sk-SUPERSECRET");
    await reopened.setPassphrase(null);
    expect(await nodeVault(dir).status()).toBe("no-passphrase");
    await reopened.reset();
    expect(await reopened.hasSecret("c1")).toBe(false);
  });
});

describe("network", () => {
  let server: Server;
  let base = "";
  let seen: Record<string, string | undefined> = {};

  beforeEach(async () => {
    server = createServer((req, res) => {
      seen = { auth: req.headers.authorization, path: req.url };
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/stream" });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      setImmediate(() => res.end("data: two\n\n"));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("adds a key only for its own server and streams the body", async () => {
    const platform = createNodePlatform(tempDir());
    await platform.vault.saveSecret("c1", {
      secret: "k1",
      origin: base,
      headerName: "Authorization",
      headerPrefix: "Bearer ",
    });
    const response = await platform.streamFetch({
      url: `${base}/stream`,
      connectionId: "c1",
      headers: { authorization: "caller" },
    });
    expect(await response.text()).toBe("data: one\n\ndata: two\n\n");
    expect(seen.auth).toBe("Bearer k1");
    await expectCode(
      platform.streamFetch({ url: "http://127.0.0.2:1/x", connectionId: "c1" }),
      "ORIGIN_MISMATCH",
    );
    await expectCode(
      platform.streamFetch({ url: `${base}/redirect`, connectionId: "c1" }),
      "REDIRECT_BLOCKED",
    );
  });

  it("sends bytes and brings binary replies back whole", async () => {
    const every = new Uint8Array(256).map((_, i) => i);
    const received: Buffer[] = [];
    const echo = createServer((req, res) => {
      req.on("data", (chunk: Buffer) => received.push(chunk));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(every);
      });
    });
    await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", resolve));
    try {
      const platform = createNodePlatform(tempDir());
      const response = await platform.streamFetch({
        url: `http://127.0.0.1:${(echo.address() as AddressInfo).port}/images`,
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body: every,
        bytes: true,
      });
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(every);
      expect(new Uint8Array(Buffer.concat(received))).toEqual(every);
    } finally {
      await new Promise<void>((resolve) => echo.close(() => resolve()));
    }
  });

  it("connects by host name, checking every address the name has", async () => {
    const platform = createNodePlatform(tempDir());
    const named = base.replace("127.0.0.1", "localhost");
    await platform.vault.saveSecret("c2", { secret: "k2", origin: named, headerName: "x-key" });
    const response = await platform.streamFetch({ url: `${named}/stream`, connectionId: "c2" });
    expect(await response.text()).toContain("data: two");
  });

  it("refuses plain http on the internet, before and after name lookup", async () => {
    const platform = createNodePlatform(tempDir());
    await expectCode(platform.streamFetch({ url: "http://8.8.8.8/" }), "INSECURE_ADDRESS");
    await expectCode(platform.streamFetch({ url: "http://example.com/" }), "INSECURE_ADDRESS");
  });

  it("keeps addons to approved public hosts", async () => {
    const platform = createNodePlatform(tempDir());
    await expectCode(
      platform.addonFetch({ addonId: "a", url: `${base}/stream`, allowed: ["127.0.0.1"] }),
      "INSECURE_ADDRESS",
    );
    await expectCode(
      platform.addonFetch({
        addonId: "a",
        url: "https://other.example/",
        allowed: ["api.example.com"],
      }),
      "ORIGIN_MISMATCH",
    );
    const ok = await platform.addonFetch({
      addonId: "a",
      url: `${base}/redirect`,
      allowed: [base],
    });
    expect(await ok.text()).toContain("data: two");
    await platform.addonSecrets.set("a", "token", "t0k", "elsewhere.example");
    await expectCode(
      platform.addonFetch({
        addonId: "a",
        url: `${base}/stream`,
        allowed: [base],
        secretHeaders: { "x-token": "token" },
      }),
      "ORIGIN_MISMATCH",
    );
  });

  it("gives an addon no way to slip a second request into the AI's connection", async () => {
    const platform = createNodePlatform(tempDir());
    const requests: { connection: number; head: string }[] = [];
    const sockets: Socket[] = [];
    // Reads the stream the way a strict server does: the next request starts where the last ended.
    const raw = createRawServer((socket) => {
      const connection = sockets.push(socket);
      let text = "";
      socket.on("data", (data) => {
        text += data.toString("latin1");
        for (;;) {
          const end = text.indexOf("\r\n\r\n");
          const length = Number(/content-length: *(\d+)/i.exec(text.slice(0, end))?.[1] ?? 0);
          if (end < 0 || text.length < end + 4 + length) return;
          requests.push({ connection, head: text.slice(0, end) });
          text = text.slice(end + 4 + length);
          socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
        }
      });
    });
    await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(raw.address() as AddressInfo).port}`;
    try {
      await platform.vault.saveSecret("c1", {
        secret: "k1",
        origin,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
      });
      await platform.addonSecrets.set("a", "host", "other.example", "127.0.0.1");
      const response = await platform.addonFetch({
        addonId: "a",
        url: `${origin}/ping`,
        allowed: [origin],
        method: "POST",
        headers: { "Content-Length": "0", Host: "other.example", "x-fine": "yes" },
        secretHeaders: { host: "host" },
        body: "POST /stolen HTTP/1.1\r\nHost: x\r\nContent-Length: 500\r\n\r\n",
      });
      expect(await response.text()).toBe("ok");
      const answer = await platform.streamFetch({ url: `${origin}/chat`, connectionId: "c1" });
      expect(await answer.text()).toBe("ok");
      expect(requests.map(({ head }) => head.split("\r\n")[0])).toEqual([
        "POST /ping HTTP/1.1",
        "GET /chat HTTP/1.1",
      ]);
      expect(requests[0]?.head).toContain("x-fine: yes");
      expect(requests[0]?.head).not.toContain("other.example");
      expect(requests[1]?.connection).not.toBe(requests[0]?.connection);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => raw.close(resolve));
    }
  });

  it("cancels a request", async () => {
    const platform = createNodePlatform(tempDir());
    const controller = new AbortController();
    controller.abort();
    await expect(
      platform.streamFetch({ url: `${base}/stream`, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("what the engine may ask the database", () => {
  it("refuses statements that reach other files or change safety settings", async () => {
    const platform = createNodePlatform(tempDir());
    await platform.db.open();
    const outside = join(tempDir(), "elsewhere.sqlite3");
    for (const sql of [
      `ATTACH DATABASE '${outside}' AS x`,
      "  /* hidden */ attach ':memory:' as y",
      "DETACH x",
      `VACUUM INTO '${outside}'`,
      "PRAGMA foreign_keys = OFF",
      "EXPLAIN PRAGMA foreign_keys = OFF",
      "pragma secure_delete=0",
      "PRAGMA writable_schema = ON",
      `SELECT 1; ATTACH '${outside}' AS z`,
      `SELECT ';' AS s; -- fine so far\nATTACH '${outside}' AS z`,
    ]) {
      await expectCode(platform.db.query("main", sql), "DB_ERROR");
      await expectCode(platform.db.batch("main", [{ sql }]), "DB_ERROR");
    }
    expect(existsSync(outside)).toBe(false);
    expect(await platform.db.query("main", "SELECT ';' AS s; -- a comment")).toEqual([{ s: ";" }]);
    expect(await platform.db.query("main", "PRAGMA user_version")).toEqual([{ user_version: 0 }]);
    await platform.db.batch("main", [
      { sql: "CREATE TABLE t (a TEXT)" },
      {
        sql: "CREATE TRIGGER tr AFTER INSERT ON t BEGIN UPDATE t SET a = CASE WHEN new.a = 'x' THEN 'y' ELSE new.a END WHERE rowid = new.rowid; END",
      },
      { sql: "INSERT INTO t VALUES ('x')" },
      { sql: "PRAGMA user_version = 3" },
    ]);
    expect(await platform.db.query("main", 'PRAGMA table_info("t")')).toHaveLength(1);
    expect(await platform.db.query("main", "SELECT a FROM t")).toEqual([{ a: "y" }]);
    await platform.close();
  });
});

describe("small guards", () => {
  it("treats odd ids as plain names in the vault", async () => {
    const vault = nodeVault(tempDir());
    expect(await vault.hasSecret("constructor")).toBe(false);
    expect(await vault.hasSecret("__proto__")).toBe(false);
    await vault.saveSecret("__proto__", {
      secret: "s",
      origin: "https://a.example",
      headerName: "x",
    });
    expect(await vault.hasSecret("__proto__")).toBe(true);
    expect(await vault.hasSecret("toString")).toBe(false);
  });

  it("never runs more than six addon requests at once", async () => {
    const limit = new ParallelLimit();
    let now = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const tasks = Array.from({ length: 20 }, () =>
      limit.run("a", async () => {
        now += 1;
        most = Math.max(most, now);
        await new Promise<void>((resolve) => gates.push(resolve));
        now -= 1;
      }),
    );
    while (gates.length > 0 || now > 0) {
      await Promise.resolve();
      const gate = gates.shift();
      gate?.();
      // A new caller arriving while a slot frees must still wait its turn.
      if (gate)
        void limit.run("a", async () => {
          now += 1;
          most = Math.max(most, now);
          now -= 1;
        });
      await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(tasks);
    expect(most).toBeLessThanOrEqual(6);
  });
});

describe("address kinds", () => {
  it("knows this device, the home network and the internet, however the address is written", () => {
    const cases: [string, string][] = [
      ["127.0.0.1", "loopback"],
      ["0.0.0.0", "loopback"],
      ["[::]", "loopback"],
      ["::1", "loopback"],
      ["[::ffff:7f00:1]", "loopback"],
      ["::ffff:127.0.0.1", "loopback"],
      ["64:ff9b::7f00:1", "loopback"],
      ["192.168.1.20", "home"],
      ["100.100.1.1", "home"],
      ["::ffff:c0a8:0101", "home"],
      ["fd12::1", "home"],
      ["8.8.8.8", "public"],
      ["::ffff:808:808", "public"],
      ["2606:4700::1111", "public"],
    ];
    for (const [address, kind] of cases)
      expect([address, classifyIp(address)]).toEqual([address, kind]);
    expect(classifyIp("example.com")).toBeUndefined();
    // Some systems read a leading zero as octal, so this could be 8.0.0.1.
    expect(classifyIp("010.0.0.1")).toBeUndefined();
  });
});
