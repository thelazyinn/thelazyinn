import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlatformError } from "@thelazyinn/platform";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeDbHost, createNodePlatform, nodeFileStore, nodeVault } from "../src/index.js";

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

describe("database host", () => {
  it("commits a batch completely or not at all", () => {
    const host = createNodeDbHost(tempDir());
    host.open();
    host.batch("main", [{ sql: "CREATE TABLE t (x INTEGER PRIMARY KEY, y TEXT NOT NULL) STRICT" }]);
    expect(() =>
      host.batch("main", [
        { sql: "INSERT INTO t VALUES (1, 'a')" },
        { sql: "INSERT INTO t VALUES (2, NULL)" },
      ]),
    ).toThrow(PlatformError);
    expect(host.query("main", "SELECT count(*) AS n FROM t")).toEqual([{ n: 0 }]);
    host.batch("main", [{ sql: "INSERT INTO t VALUES (?, ?)", params: [1, "a"] }]);
    host.batch("main", [{ sql: "INSERT INTO t VALUES (?, ?)", params: [2, "b"] }]);
    expect(host.query("main", "SELECT y FROM t ORDER BY x")).toEqual([{ y: "a" }, { y: "b" }]);
  });

  it("refuses writes through query", () => {
    const host = createNodeDbHost(tempDir());
    host.open();
    host.batch("main", [{ sql: "CREATE TABLE t (x INTEGER)" }]);
    expect(() => host.query("main", "INSERT INTO t VALUES (1)")).toThrow(PlatformError);
    host.batch("main", [{ sql: "INSERT INTO t VALUES (1)" }]);
    expect(host.query("main", "SELECT count(*) AS n FROM t")).toEqual([{ n: 1 }]);
  });

  it("enforces links on main but not on work", () => {
    const host = createNodeDbHost(tempDir());
    host.open();
    const schema = [
      { sql: "CREATE TABLE p (id TEXT PRIMARY KEY)" },
      { sql: "CREATE TABLE c (id TEXT PRIMARY KEY, p TEXT REFERENCES p(id))" },
    ];
    host.batch("main", schema);
    expect(() => host.batch("main", [{ sql: "INSERT INTO c VALUES ('c', 'missing')" }])).toThrow();
    host.createWork("empty");
    host.batch("work", schema);
    host.batch("work", [{ sql: "INSERT INTO c VALUES ('c', 'missing')" }]);
    expect(() => host.promoteWork("migration")).toThrow(/broken links/);
    host.batch("work", [{ sql: "INSERT INTO p VALUES ('missing')" }]);
    host.promoteWork("migration");
    expect(host.query("main", "SELECT id FROM c")).toEqual([{ id: "c" }]);
  });

  it("keeps the old database as a safety copy and survives reopening", () => {
    const dir = tempDir();
    const host = createNodeDbHost(dir);
    host.open();
    host.createWork("empty");
    host.batch("work", [
      { sql: "CREATE TABLE t (v TEXT)" },
      { sql: "INSERT INTO t VALUES ('one')" },
    ]);
    host.promoteWork("setup");
    expect(host.listSafetyCopies()).toEqual([]);
    host.createWork("main");
    host.batch("work", [{ sql: "UPDATE t SET v = 'two'" }]);
    host.promoteWork("migration");
    const copies = host.listSafetyCopies();
    expect(copies).toHaveLength(1);
    expect(copies[0]?.reason).toBe("migration");
    host.close();

    const again = createNodeDbHost(dir);
    again.open();
    expect(again.query("main", "SELECT v FROM t")).toEqual([{ v: "two" }]);
    again.restoreSafetyCopy(copies[0]?.id ?? "");
    expect(again.query("main", "SELECT v FROM t")).toEqual([{ v: "one" }]);
    expect(again.listSafetyCopies().map((c) => c.reason)).toEqual(["replaced"]);
    again.close();
  });

  it("removes a work copy and stray files left by a crash", () => {
    const dir = tempDir();
    const host = createNodeDbHost(dir);
    host.open();
    host.createWork("main");
    host.batch("work", [{ sql: "CREATE TABLE half (x)" }]);
    // No close: the process "crashes" with a work copy open.
    const before = readdirSync(dir).filter((f) => f.endsWith(".sqlite3"));
    expect(before).toHaveLength(3);
    const again = createNodeDbHost(dir);
    again.open();
    const after = readdirSync(dir).filter((f) => f.endsWith(".sqlite3"));
    expect(after).toHaveLength(2);
    expect(
      again.query("main", "SELECT count(*) AS n FROM sqlite_schema WHERE name = 'half'"),
    ).toEqual([{ n: 0 }]);
  });

  it("copies main into work as one consistent moment, leaving main untouched until promoted", () => {
    const host = createNodeDbHost(tempDir());
    host.open();
    host.batch("main", [
      { sql: "CREATE TABLE t (v INTEGER)" },
      { sql: "INSERT INTO t VALUES (1)" },
    ]);
    host.createWork("main");
    host.batch("main", [{ sql: "INSERT INTO t VALUES (2)" }]);
    host.batch("work", [{ sql: "INSERT INTO t VALUES (3)" }]);
    expect(host.query("work", "SELECT v FROM t ORDER BY v")).toEqual([{ v: 1 }, { v: 3 }]);
    expect(host.query("main", "SELECT v FROM t ORDER BY v")).toEqual([{ v: 1 }, { v: 2 }]);
    host.discardWork();
    expect(() => host.query("work", "SELECT 1")).toThrow(/no work database/);
  });

  it("erases deleted text from the files when asked", () => {
    const dir = tempDir();
    const host = createNodeDbHost(dir);
    host.open();
    host.batch("main", [
      { sql: "CREATE TABLE m (t TEXT)" },
      { sql: "INSERT INTO m VALUES ('SECRET-ZEPHYR-TEXT')" },
    ]);
    host.batch("main", [{ sql: "DELETE FROM m" }], { erase: true });
    for (const name of readdirSync(dir)) {
      expect(readFileSync(join(dir, name)).includes("SECRET-ZEPHYR-TEXT")).toBe(false);
    }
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

  it("cancels a request", async () => {
    const platform = createNodePlatform(tempDir());
    const controller = new AbortController();
    controller.abort();
    await expect(
      platform.streamFetch({ url: `${base}/stream`, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
