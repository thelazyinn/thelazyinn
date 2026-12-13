import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { afterEach, describe, expect, it } from "vitest";
import {
  CURRENT_SCHEMA,
  cleanUpFiles,
  openStore,
  SCHEMA_VERSION,
  Store,
  startupCleanup,
} from "../src/db/store.js";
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
    expect(await openStore(platform(dir).p.db)).toEqual({ status: "tooNew", version: 2 });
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
