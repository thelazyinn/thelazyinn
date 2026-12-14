import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { SCHEMA_V1, SCHEMA_V2 } from "../src/db/schema.js";
import {
  CURRENT_SCHEMA,
  cleanUpFiles,
  openStore,
  SCHEMA_VERSION,
  Store,
  startupCleanup,
} from "../src/db/store.js";
import { createEngine } from "../src/engine/engine.js";
import { createChat, deleteChat } from "../src/stories/chats.js";
import {
  addMessage,
  addVersion,
  deleteMessage,
  editMessage,
  nodeStateStatement,
  readBranch,
  readNodeState,
  selectMessage,
  setContextStart,
  undo,
} from "../src/stories/tree.js";
import { testSandbox } from "./test-sandbox.js";

const opened: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const p of opened.splice(0)) await p.close();
});

function platform(dir = mkdtempSync(join(tmpdir(), "lazyinn-stories-"))) {
  const p = createNodePlatform(dir);
  opened.push(p);
  return { p, dir };
}

class TestClock {
  constructor(public t = Date.now()) {}
  now() {
    this.t += 1;
    return this.t;
  }
}

async function ready(dir?: string) {
  const { p, dir: d } = platform(dir);
  const clock = new TestClock();
  const result = await openStore(p.db);
  expect(result.status).toBe("ready");
  return { p, dir: d, clock, store: new Store(p.db, clock), result };
}

const text = (t: string) => [{ type: "text" as const, text: t }];

async function story(store: Store) {
  return createChat(store, {
    title: "Tavern",
    participants: [
      { kind: "human", role: "player", name: "Sudip" },
      { kind: "ai", role: "npc", name: "Mira" },
    ],
    greetings: ["Welcome in.", "Oh, a traveller."],
  });
}

const texts = (messages: { parts: { type: string; text?: string }[] }[]) =>
  messages.map((m) => m.parts.map((p) => p.text ?? "").join(""));

describe("opening the database", () => {
  it("builds version 1 on first open, and opens it again unchanged", async () => {
    const { p, dir, result } = await ready();
    expect(result).toMatchObject({ createdNew: true });
    const version = await p.db.query("main", "PRAGMA user_version");
    expect(Number(version[0]?.user_version)).toBe(SCHEMA_VERSION);
    expect(await p.db.listSafetyCopies()).toEqual([]);
    await p.close();
    opened.pop();
    const again = platform(dir).p;
    expect(await openStore(again.db)).toMatchObject({ status: "ready", createdNew: false });
  });

  it("refuses a database from a newer app", async () => {
    const { p, dir } = await ready();
    await p.db.createWork("main");
    await p.db.batch("work", [{ sql: `PRAGMA user_version = ${SCHEMA_VERSION + 1}` }]);
    await p.db.promoteWork("migration");
    await p.close();
    opened.pop();
    expect(await openStore(platform(dir).p.db)).toEqual({
      status: "tooNew",
      version: SCHEMA_VERSION + 1,
    });
  });

  it("migrates a version 1 database to today's version, keeping data and marking 0.2 addons as needsUpdate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-v1-"));
    const { p: v1Platform } = platform(dir);
    const v1Open = await openStore(v1Platform.db, {
      schema: {
        version: 1,
        build: () => [...SCHEMA_V1.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 1" }],
        migrations: {},
      },
    });
    expect(v1Open).toMatchObject({ status: "ready", createdNew: true });
    const v1Store = new Store(v1Platform.db);
    const chatId = await story(v1Store);
    const msgId = await addMessage(v1Store, chatId, {
      role: "user",
      participantId: null,
      parts: [{ type: "text", text: "Kept across upgrade" }],
    });
    const oldManifest = {
      id: "old.addon",
      name: "Old Addon",
      version: "0.9.0",
      sdkVersion: "^0.2.0",
      permissions: ["chat:read"],
      hosts: [],
      tools: [],
      slots: [],
    };
    const pkgHash = "a".repeat(64);
    await v1Store.batch([
      {
        sql: "INSERT INTO files (hash, mimeType, byteSize, createdAt) VALUES (?, 'application/zip', 4, 1)",
        params: [pkgHash],
      },
      {
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, packageHash, isBundled, isEnabled, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1, 1)`,
        params: [
          "old.addon",
          "Old Addon",
          "0.9.0",
          JSON.stringify(oldManifest),
          JSON.stringify({ permissions: ["chat:read"] }),
          pkgHash,
        ],
      },
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, dataVersion, updatedAt)
              VALUES ('old.addon', 'kv', 'saved', '"treasure"', 1, 1)`,
      },
      nodeStateStatement(v1Store, chatId, msgId, "old.addon", { hp: 10 }, 1),
    ]);
    await v1Platform.close();
    opened.pop();

    const { p: v2Platform } = platform(dir);
    const engine = createEngine({
      platform: v2Platform,
      appVersion: "0.3.0",
      sandbox: testSandbox(),
    });
    const started = await engine.request("app.start");
    expect(started.status).toBe("ready");

    const ver = await v2Platform.db.query("main", "PRAGMA user_version");
    expect(Number(ver[0]?.user_version)).toBe(SCHEMA_VERSION);

    const openedChat = await engine.request("chats.open", { id: chatId });
    expect(openedChat.title).toBe("Tavern");
    expect(openedChat.messages.some((m) => m.id === msgId)).toBe(true);

    const addons = await engine.request("addons.list");
    const oldAddon = addons.find((a) => a.id === "old.addon");
    expect(oldAddon).toMatchObject({
      id: "old.addon",
      isEnabled: false,
      status: "needsUpdate",
      isLegacy: true,
    });
    await expect(
      engine.request("addons.setEnabled", { id: "old.addon", isEnabled: true }),
    ).rejects.toMatchObject({ code: "ADDON_FAILED" });

    const kv = await v2Platform.db.query(
      "main",
      "SELECT valueJson FROM addon_storage WHERE addonId = 'old.addon' AND key = 'saved'",
    );
    expect(kv).toEqual([{ valueJson: '"treasure"' }]);
    const ns = await readNodeState(new Store(v2Platform.db), chatId, "old.addon", msgId);
    expect(ns?.state).toEqual({ hp: 10 });

    for (const table of [
      "message_originals",
      "chat_addons",
      "preset_addons",
      "addon_windows",
      "addon_requires",
      "addon_files",
    ]) {
      expect(await v2Platform.db.query("main", `SELECT count(*) AS n FROM ${table}`)).toEqual([
        { n: 0 },
      ]);
    }
  });

  it("migrates a version 2 database, keeping where addon windows were", async () => {
    const { p } = platform();
    await openStore(p.db, {
      schema: {
        version: 2,
        build: () => [...SCHEMA_V2.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 2" }],
        migrations: {},
      },
    });
    await p.db.batch("main", [
      {
        sql: "INSERT INTO addon_windows (addonId, windowId, x, isOpen, updatedAt) VALUES ('a', 'w', 5, 1, 1)",
      },
    ]);
    await p.close();
    expect(await openStore(p.db)).toMatchObject({ status: "ready", migratedFrom: 2 });
    expect(await p.db.query("main", "SELECT x, isOpen, optionsJson FROM addon_windows")).toEqual([
      { x: 5, isOpen: 1, optionsJson: null },
    ]);
  });

  it("restores a version 1 backup into today's database and migrates it", async () => {
    const { p: v1Platform } = platform();
    await openStore(v1Platform.db, {
      schema: {
        version: 1,
        build: () => [...SCHEMA_V1.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 1" }],
        migrations: {},
      },
    });
    const v1Store = new Store(v1Platform.db);
    const chatId = await story(v1Store);
    const msgId = await addMessage(v1Store, chatId, {
      role: "user",
      participantId: null,
      parts: [{ type: "text", text: "From v1 backup" }],
    });
    const tables = (
      await v1Platform.db.query(
        "main",
        `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name <> 'message_search' AND name NOT LIKE 'message_search_%' ORDER BY name`,
      )
    ).map((r) => String(r.name));
    const entries: Record<string, Uint8Array> = {};
    const counts: Record<string, number> = {};
    for (const table of tables) {
      const rows = await v1Platform.db.query("main", `SELECT * FROM "${table}"`);
      counts[table] = rows.length;
      entries[`tables/${table}.json`] = strToU8(JSON.stringify(rows));
    }
    entries["manifest.json"] = strToU8(
      JSON.stringify({
        format: "lazyinn-backup/1",
        schemaVersion: 1,
        appVersion: "0.1.0",
        createdAt: 1,
        counts,
        files: [],
      }),
    );
    const v1Zip = new Blob([zipSync(entries) as Uint8Array<ArrayBuffer>], {
      type: "application/zip",
    });

    const { p: v2Platform } = platform();
    const engine = createEngine({
      platform: v2Platform,
      appVersion: "0.3.0",
      sandbox: testSandbox(),
    });
    expect((await engine.request("app.start")).status).toBe("ready");
    const seen = await engine.request("backup.inspect", { file: v1Zip });
    const restored = await engine.request("backup.restore", { id: seen.id });
    expect(restored.status).toBe("ready");
    const ver = await v2Platform.db.query("main", "PRAGMA user_version");
    expect(Number(ver[0]?.user_version)).toBe(SCHEMA_VERSION);
    const openedChat = await engine.request("chats.open", { id: chatId });
    expect(openedChat.messages.some((m) => m.id === msgId)).toBe(true);
    expect(
      await v2Platform.db.query("main", "SELECT count(*) AS n FROM message_originals"),
    ).toEqual([{ n: 0 }]);
  });

  it("runs migrations on a copy and keeps the old database as a safety copy", async () => {
    const { p, dir, store } = await ready();
    await story(store);
    await p.close();
    opened.pop();
    const next = {
      ...CURRENT_SCHEMA,
      version: SCHEMA_VERSION + 1,
      migrations: { [SCHEMA_VERSION]: ["ALTER TABLE chats ADD COLUMN mood TEXT"] },
    };
    const again = platform(dir).p;
    expect(await openStore(again.db, { schema: next })).toMatchObject({
      status: "ready",
      migratedFrom: SCHEMA_VERSION,
    });
    expect(await again.db.listSafetyCopies()).toEqual([
      expect.objectContaining({ reason: "migration" }),
    ]);
    expect(await again.db.query("main", "SELECT title, mood FROM chats")).toEqual([
      { title: "Tavern", mood: null },
    ]);
  });

  it("leaves the database alone when a migration fails its checks", async () => {
    const { p, dir, store } = await ready();
    await story(store);
    await p.close();
    opened.pop();
    const broken = {
      ...CURRENT_SCHEMA,
      version: SCHEMA_VERSION + 1,
      migrations: { [SCHEMA_VERSION]: ["UPDATE chat_participants SET chatId = 'missing'"] },
    };
    const again = platform(dir).p;
    await expect(openStore(again.db, { schema: broken })).rejects.toMatchObject({
      code: "DB_CHECK_FAILED",
    });
    expect(await again.db.query("main", "SELECT title FROM chats")).toEqual([{ title: "Tavern" }]);
    expect(await again.db.listSafetyCopies()).toEqual([]);
    expect(await openStore(again.db)).toMatchObject({ status: "ready" });
  });
});

describe("stories and their branches", () => {
  it("adds every greeting as a root to swipe, opening the first", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    const branch = await readBranch(store, chatId);
    expect(texts(branch.messages)).toEqual(["Welcome in."]);
    expect(branch.messages[0]).toMatchObject({ versionIndex: 0, versionCount: 2 });
    const second = branch.messages[0]?.versionIds[1] as string;
    await selectMessage(store, chatId, second);
    expect(texts((await readBranch(store, chatId)).messages)).toEqual(["Oh, a traveller."]);
  });

  it("keeps swipes as siblings and returns to the branch last open under each message", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    const user = await addMessage(store, chatId, {
      role: "user",
      participantId: null,
      parts: text("Hi"),
    });
    const a = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("A"),
    });
    const b = await addVersion(store, a, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("B"),
    });
    await addMessage(store, chatId, {
      role: "user",
      participantId: null,
      parts: text("deeper on B"),
    });
    let branch = await readBranch(store, chatId);
    expect(texts(branch.messages)).toEqual(["Welcome in.", "Hi", "B", "deeper on B"]);
    expect(branch.messages[2]).toMatchObject({ versionIndex: 1, versionCount: 2 });

    await selectMessage(store, chatId, a);
    expect(texts((await readBranch(store, chatId)).messages)).toEqual(["Welcome in.", "Hi", "A"]);
    await selectMessage(store, chatId, b);
    branch = await readBranch(store, chatId);
    expect(texts(branch.messages)).toEqual(["Welcome in.", "Hi", "B", "deeper on B"]);
    await selectMessage(store, chatId, user);
    expect(texts((await readBranch(store, chatId)).messages).at(-1)).toBe("deeper on B");
  });

  it("undo returns the last message to the box and keeps it in the tree", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    await addMessage(store, chatId, {
      role: "user",
      participantId: null,
      parts: text("Hello there"),
    });
    await addMessage(store, chatId, { role: "assistant", participantId: null, parts: text("Hi!") });
    await store.batch([
      {
        sql: "INSERT INTO drafts (chatId, text, updatedAt) VALUES (?, 'half typed', 1)",
        params: [chatId],
      },
    ]);
    const result = await undo(store, chatId);
    expect(result?.draftText).toBe("Hello there\n\nhalf typed");
    expect(texts((await readBranch(store, chatId)).messages)).toEqual(["Welcome in."]);
    expect(
      Number(
        (
          await store.one<{ n: number }>("SELECT count(*) AS n FROM messages WHERE chatId = ?", [
            chatId,
          ])
        )?.n,
      ),
    ).toBe(4);
    const leaf = await store.one<{ lastChildId: string | null }>(
      "SELECT lastChildId FROM messages WHERE id = (SELECT currentLeafId FROM chats WHERE id = ?)",
      [chatId],
    );
    expect(leaf?.lastChildId).toBeNull();
  });

  it("edits in place and drops provider signatures", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    const id = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: [
        {
          type: "text",
          text: "old",
          signature: { value: "sig", protocol: "x", baseUrl: "y", modelId: "z" },
        },
      ],
    });
    await editMessage(store, id, [
      {
        type: "text",
        text: "new words",
        signature: { value: "sig", protocol: "x", baseUrl: "y", modelId: "z" },
      },
    ]);
    const row = await store.one<{ partsJson: string; searchText: string }>(
      "SELECT partsJson, searchText FROM messages WHERE id = ?",
      [id],
    );
    expect(JSON.parse(row?.partsJson ?? "")).toEqual([{ type: "text", text: "new words" }]);
    expect(row?.searchText).toBe("new words");
    const hits = await store.all(
      "SELECT rowid FROM message_search WHERE message_search MATCH 'words'",
    );
    expect(hits.length).toBe(1);
  });

  it("deletes one message: later messages stay, its versions move to the next one", async () => {
    const { store, dir } = await ready();
    const chatId = await story(store);
    await addMessage(store, chatId, { role: "user", participantId: null, parts: text("question") });
    const a = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("secretanswer A"),
    });
    const b = await addVersion(store, a, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("answer B"),
    });
    await selectMessage(store, chatId, a);
    await addMessage(store, chatId, { role: "user", participantId: null, parts: text("after A") });

    await deleteMessage(store, chatId, a);
    const branch = await readBranch(store, chatId);
    expect(texts(branch.messages)).toEqual(["Welcome in.", "question", "after A"]);
    expect(branch.messages[2]?.versionIds).toEqual(expect.arrayContaining([b]));

    const words = readdirSync(join(dir, "db"))
      .map((f) => readFileSync(join(dir, "db", f)))
      .some((bytes) => bytes.includes(Buffer.from("secretanswer")));
    expect(words).toBe(false);
  });

  it("opens another version when the open leaf is deleted, or moves up", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    await addMessage(store, chatId, { role: "user", participantId: null, parts: text("q") });
    const a = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("A"),
    });
    const b = await addVersion(store, a, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("B"),
    });
    expect(await deleteMessage(store, chatId, b)).toBe(a);
    const user = (await readBranch(store, chatId)).messages[1]?.id;
    expect(await deleteMessage(store, chatId, a)).toBe(user);
  });

  it("moves where the AI starts reading only for the open leaf", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    const first = await addMessage(store, chatId, {
      role: "user",
      participantId: null,
      parts: text("1"),
    });
    const reply = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("2"),
    });
    await setContextStart(store, chatId, first);
    expect((await readBranch(store, chatId)).contextStartId).toBe(first);
    await addMessage(store, chatId, { role: "user", participantId: null, parts: text("3") });
    expect((await readBranch(store, chatId)).contextStartId).toBe(first);
    await selectMessage(store, chatId, reply);
    await deleteMessage(store, chatId, first);
    expect((await readBranch(store, chatId)).contextStartId).toBe(reply);
  });

  it("a swipe keeps the start, or points at itself when the old version did", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    await addMessage(store, chatId, { role: "user", participantId: null, parts: text("1") });
    const a = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("2"),
    });
    await setContextStart(store, chatId, a);
    const b = await addVersion(store, a, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("2b"),
    });
    expect((await readBranch(store, chatId)).contextStartId).toBe(b);
  });

  it("rolls addon state back with the branch", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    await store.batch([nodeStateStatement(store, chatId, null, "rpg", { hp: 10 })]);
    const a = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("hit"),
    });
    await store.batch([nodeStateStatement(store, chatId, a, "rpg", { hp: 7 })]);
    expect((await readNodeState(store, chatId, "rpg"))?.state).toEqual({ hp: 7 });
    const b = await addVersion(store, a, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("miss"),
    });
    expect((await readNodeState(store, chatId, "rpg"))?.state).toEqual({ hp: 10 });
    await store.batch([nodeStateStatement(store, chatId, b, "rpg", null)]);
    expect(await readNodeState(store, chatId, "rpg")).toBeUndefined();
    await selectMessage(store, chatId, a);
    expect((await readNodeState(store, chatId, "rpg"))?.state).toEqual({ hp: 7 });
  });

  it("allows one arriving reply per story, and other stories at the same time", async () => {
    const { store } = await ready();
    const one = await story(store);
    const two = await story(store);
    const streaming = {
      role: "assistant" as const,
      participantId: null,
      parts: text("..."),
      status: "streaming" as const,
    };
    await addMessage(store, one, streaming);
    await addMessage(store, two, streaming);
    await expect(addMessage(store, one, streaming)).rejects.toThrow();
  });

  it("deletes a whole story and leaves nothing behind", async () => {
    const { store } = await ready();
    const chatId = await story(store);
    const id = await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("x"),
    });
    await store.batch([nodeStateStatement(store, chatId, id, "rpg", { a: 1 })]);
    await deleteChat(store, chatId);
    for (const table of ["chats", "messages", "chat_participants", "node_state"]) {
      expect(await store.all(`SELECT * FROM ${table}`)).toEqual([]);
    }
  });
});

describe("startup", () => {
  it("turns cut-off replies into stopped ones with a usage row", async () => {
    const { store, p } = await ready();
    const chatId = await story(store);
    await addMessage(store, chatId, {
      role: "assistant",
      participantId: null,
      parts: text("half a sentence"),
      status: "streaming",
      modelId: "m",
    });
    const report = await startupCleanup(store, p.files);
    expect(report.stoppedReplies).toBe(1);
    expect(
      await store.all("SELECT status, searchText FROM messages WHERE status <> 'complete'"),
    ).toEqual([{ status: "stopped", searchText: "half a sentence" }]);
    expect(await store.all("SELECT outcome, costSource, modelId FROM usage_log")).toEqual([
      { outcome: "stopped", costSource: "unknown", modelId: "m" },
    ]);
  });

  it("removes old unused files and keeps used, new and safety-copy-protected ones", async () => {
    const { store, p } = await ready();
    const clock = store.clock as TestClock;
    const used = await p.files.put(new Blob(["used"]));
    const unused = await p.files.put(new Blob(["unused"]));
    const orphan = await p.files.put(new Blob(["orphan"]));
    await store.batch([
      {
        sql: "INSERT INTO files (hash, mimeType, byteSize, createdAt) VALUES (?, 'image/png', 4, ?)",
        params: [used, clock.t],
      },
      {
        sql: "INSERT INTO files (hash, mimeType, byteSize, createdAt) VALUES (?, 'image/png', 6, ?)",
        params: [unused, clock.t],
      },
      {
        sql: "INSERT INTO personas (id, name, avatarHash, createdAt, updatedAt) VALUES ('p', 'Me', ?, 1, 1)",
        params: [used],
      },
    ]);
    expect(await cleanUpFiles(store, p.files)).toBe(0);
    clock.t = Date.now() + 2 * 24 * 60 * 60 * 1000;
    expect(await cleanUpFiles(store, p.files)).toBe(2);
    expect((await p.files.list()).map((f) => f.hash).sort()).toEqual([used]);
    expect(orphan).not.toBe(used);
  });

  it("removes safety copies after 7 days", async () => {
    const { store, p } = await ready();
    await p.db.createWork("main");
    await p.db.promoteWork("restore");
    expect((await startupCleanup(store, p.files)).safetyCopies.length).toBe(1);
    (store.clock as TestClock).t = Date.now() + 8 * 24 * 60 * 60 * 1000;
    const report = await startupCleanup(store, p.files);
    expect(report.removedSafetyCopies).toBe(1);
    expect(report.safetyCopies).toEqual([]);
  });
});
