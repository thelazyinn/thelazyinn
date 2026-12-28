import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { PlatformBridge, SqlStatement } from "@thelazyinn/platform";
import { afterEach, describe, expect, it } from "vitest";
import { SCHEMA_V3, SCHEMA_V4 } from "../src/db/schema.js";
import { cleanUpFiles, openStore, SCHEMA_VERSION, Store } from "../src/db/store.js";
import { storeFile } from "../src/library/characters.js";
import { deleteChat } from "../src/stories/chats.js";
import { deleteMessage, restoreOriginal } from "../src/stories/tree.js";
import { connected, PNG, person, say, setup, tale } from "./engine-setup.js";

const opened: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const p of opened.splice(0)) await p.close();
});

const REQUEST = JSON.stringify({
  prompt: "ZEBRA-PICTURE-PROMPT",
  leaveOut: "",
  size: "portrait",
  references: [],
});

async function addFile(store: Store, platform: PlatformBridge, seed: number) {
  const bytes = new Uint8Array([...PNG, seed]);
  const saved = await storeFile(store, platform.files, bytes, "image/png");
  await store.batch([saved.statement]);
  return saved.hash;
}

function pictureRow(
  store: Store,
  hash: string,
  where: { chatId?: string; messageId?: string; characterId?: string; personaId?: string },
): SqlStatement {
  const moment = where.messageId !== undefined;
  return {
    sql: `INSERT INTO pictures (id, hash, chatId, messageId, characterId, personaId, kind, madeBy, requestJson, writerId, painterId, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, 'builtin', 'builtin:openai-completions', ?)`,
    params: [
      store.id(),
      hash,
      where.chatId ?? null,
      where.messageId ?? null,
      where.characterId ?? null,
      where.personaId ?? null,
      moment ? "moment" : "portrait",
      REQUEST,
      store.now(),
    ],
  };
}

const count = async (store: Store, table: string) =>
  Number((await store.one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n);

describe("schema version 4", () => {
  it("migrates a version 3 database, keeping usage rows and accepting the new purposes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-v3-"));
    const old = createNodePlatform(dir);
    await openStore(old.db, {
      schema: {
        version: 3,
        build: () => [...SCHEMA_V3.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 3" }],
        migrations: {},
      },
    });
    await old.db.batch("main", [
      {
        sql: `INSERT INTO usage_log (id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt)
              VALUES ('u1', 'reply', 'c', 'm', NULL, 'Svc', 'model', 'complete', 10, 20, 1, 2, 0.5, 'provider', 5)`,
      },
      {
        sql: `INSERT INTO usage_log (id, purpose, connectionName, modelId, outcome, costSource, createdAt)
              VALUES ('u2', 'addon', 'Svc', 'model', 'failed', 'unknown', 6)`,
      },
      {
        sql: "INSERT INTO personas (id, name, description, createdAt, updatedAt) VALUES ('p', 'Pat', 'About', 1, 1)",
      },
    ]);
    await old.close();

    const platform = createNodePlatform(dir);
    opened.push(platform);
    expect(await openStore(platform.db)).toMatchObject({ status: "ready", migratedFrom: 3 });
    const store = new Store(platform.db);
    expect(await store.all("SELECT * FROM usage_log ORDER BY id")).toEqual([
      {
        id: "u1",
        purpose: "reply",
        chatId: "c",
        messageId: "m",
        addonId: null,
        connectionName: "Svc",
        modelId: "model",
        outcome: "complete",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 1,
        cacheWriteTokens: 2,
        amount: null,
        unit: null,
        costUsd: 0.5,
        costSource: "provider",
        createdAt: 5,
      },
      expect.objectContaining({ id: "u2", purpose: "addon", outcome: "failed" }),
    ]);
    for (const purpose of ["picture", "pictureWriter"]) {
      await store.batch([
        {
          sql: `INSERT INTO usage_log (id, purpose, connectionName, modelId, outcome, costSource, createdAt)
                VALUES (?, ?, 'Svc', 'model', 'complete', 'unknown', 7)`,
          params: [purpose, purpose],
        },
      ]);
    }
    await expect(
      store.batch([
        {
          sql: `INSERT INTO usage_log (id, purpose, connectionName, modelId, outcome, costSource, createdAt)
                VALUES ('x', 'reply', 'Svc', 'model', 'bogus', 'unknown', 7)`,
        },
      ]),
    ).rejects.toBeDefined();
    const indexes = await store.all<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'usage_log' AND name LIKE 'usage_log_%'",
    );
    expect(indexes.map((i) => i.name).sort()).toEqual([
      "usage_log_chat",
      "usage_log_message",
      "usage_log_time",
    ]);
    expect(await store.all("SELECT looks FROM personas")).toEqual([{ looks: "" }]);
    expect(await store.all("SELECT aiPictures FROM chats")).toEqual([]);
  });

  it("builds the same tables, columns and indexes fresh as by migrating", async () => {
    const shape = async (platform: PlatformBridge) => {
      const names = await platform.db.query(
        "main",
        "SELECT type, name, tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE 'message_search_%' ORDER BY type, name",
      );
      const tables = names.filter((r) => r.type === "table").map((r) => String(r.name));
      const columns: unknown[] = [];
      for (const table of tables) {
        const info = await platform.db.query("main", `PRAGMA table_info("${table}")`);
        columns.push([table, info.map((c) => [c.name, c.type, c.notnull, c.dflt_value, c.pk])]);
      }
      return { names, columns };
    };
    const fresh = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-fresh-")));
    opened.push(fresh);
    await openStore(fresh.db);
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-up-"));
    const old = createNodePlatform(dir);
    await openStore(old.db, {
      schema: {
        version: 3,
        build: () => [...SCHEMA_V3.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 3" }],
        migrations: {},
      },
    });
    await old.close();
    const up = createNodePlatform(dir);
    opened.push(up);
    await openStore(up.db);
    expect(await shape(up)).toEqual(await shape(fresh));
    expect(SCHEMA_V4.length).toBeGreaterThan(SCHEMA_V3.length);
    expect(SCHEMA_VERSION).toBe(10);
  });

  it("keeps picture files that only a pictures row uses", async () => {
    const { platform } = await setup();
    const store = new Store(platform.db);
    const kept = await addFile(store, platform, 1);
    const lost = await addFile(store, platform, 2);
    const persona = store.id();
    await store.batch([
      {
        sql: "INSERT INTO personas (id, name, createdAt, updatedAt) VALUES (?, 'Pat', 1, 1)",
        params: [persona],
      },
      pictureRow(store, kept, { personaId: persona }),
    ]);
    const later = new Store(platform.db, { now: () => Date.now() + 3 * 24 * 60 * 60 * 1000 });
    await cleanUpFiles(later, platform.files);
    const left = await store.all<{ hash: string }>("SELECT hash FROM files");
    expect(left.map((r) => r.hash)).toEqual([kept]);
    expect(await platform.files.get(lost)).toBeUndefined();
  });
});

describe("settings and connections", () => {
  it("starts with the picture settings off, and a deleted connection clears the painter", async () => {
    const { engine, connectionId } = await connected();
    const settings = await engine.request("settings.get");
    expect(settings).toMatchObject({
      picturePainter: null,
      pictureSize: "portrait",
      pictureStyle: "",
    });
    await engine.request("settings.set", {
      picturePainter: { kind: "builtin", connectionId, modelId: "img" },
      pictureSize: "square",
    });
    expect((await engine.request("settings.get")).picturePainter).toEqual({
      kind: "builtin",
      connectionId,
      modelId: "img",
    });
    await engine.request("connections.delete", { id: connectionId });
    expect(await engine.request("settings.get")).toMatchObject({
      picturePainter: null,
      pictureSize: "square",
    });
  });

  it("guesses what kind of model a service with many of them runs, and lets the person say", async () => {
    const { engine } = await setup();
    const { id: connectionId } = await engine.request("connections.save", {
      name: "NanoGPT",
      service: "nanogpt",
      protocol: "openai-completions",
      baseUrl: "https://api.nano-gpt.com/api/v1",
      usesKey: false,
    });
    const about = async (modelId: string, modelKind?: "pony") => {
      const picturePainter = { kind: "builtin" as const, connectionId, modelId, modelKind };
      await engine.request("settings.set", { picturePainter });
      return engine.request("pictures.painter");
    };
    expect(await about("2dn-pony-v2")).toMatchObject({ kind: "pony" });
    expect(await about("wai-illustrious-sdxl")).toMatchObject({ kind: "illustrious" });
    expect(await about("nano-banana-3")).toMatchObject({ kind: "instructions" });
    expect(await about("crystal-clear-xl")).toMatchObject({ kind: "sentences", hasDetails: false });
    expect(await about("crystal-clear-xl", "pony")).toMatchObject({ kind: "pony" });
  });

  it("treats a painter that an addon provided as none chosen", async () => {
    const { engine, platform } = await setup();
    const store = new Store(platform.db);
    await store.batch([
      {
        sql: "INSERT INTO settings (key, valueJson, updatedAt) VALUES ('picturePainter', ?, 0)",
        params: [JSON.stringify({ kind: "addon", addonId: "a", providerId: "p" })],
      },
    ]);
    expect((await engine.request("settings.get")).picturePainter).toBeNull();
  });
});

describe("looks", () => {
  it("keeps a character's looks in the card and round trips it through export and import", async () => {
    const { engine } = await setup();
    const { id } = await engine.request(
      "characters.save",
      person("Mira", { looks: "  Tall, silver braid.  " }),
    );
    expect((await engine.request("characters.get", { id })).looks).toBe("Tall, silver braid.");
    const file = await engine.request("library.export", { kind: "characters", id, format: "json" });
    const card = JSON.parse(await file.content.text()) as {
      data: { extensions: { lazyinn: { looks: string } } };
    };
    expect(card.data.extensions.lazyinn.looks).toBe("Tall, silver braid.");
    const imported = await engine.request("library.import", { file });
    const copy = imported as { characterId?: string; id?: string };
    const copyId = (copy.characterId ?? copy.id) as string;
    expect((await engine.request("characters.get", { id: copyId })).looks).toBe(
      "Tall, silver braid.",
    );
  });

  it("clearing looks removes it and keeps other extension data", async () => {
    const { engine, platform } = await setup();
    const { id } = await engine.request("characters.save", person("Mira", { looks: "Tall" }));
    await platform.db.batch("main", [
      {
        sql: "UPDATE characters SET cardJson = json_set(cardJson, '$.data.extensions.other', 'kept') WHERE id = ?",
        params: [id],
      },
    ]);
    await engine.request("characters.save", person("Mira", { id, looks: "" }));
    const row = (
      await platform.db.query("main", "SELECT cardJson FROM characters WHERE id = ?", [id])
    )[0];
    const extensions = (JSON.parse(String(row?.cardJson)) as { data: { extensions: object } }).data
      .extensions;
    expect(extensions).toEqual({ other: "kept" });
    expect((await engine.request("characters.get", { id })).looks).toBe("");
  });

  it("refuses a looks text that is too long, and cuts back an imported one", async () => {
    const { engine } = await setup();
    await expect(
      engine.request("characters.save", person("Mira", { looks: "x".repeat(2001) })),
    ).rejects.toMatchObject({ code: "INVALID" });
    const card = (looks: unknown) => ({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: { name: "Stranger", extensions: { lazyinn: { looks, keep: 1 } } },
    });
    const send = async (looks: unknown) => {
      const file = {
        name: "s.json",
        content: new Blob([JSON.stringify(card(looks))], { type: "application/json" }),
      };
      const result = (await engine.request("library.import", { file, choice: "keepBoth" })) as {
        characterId?: string;
        id?: string;
      };
      return engine.request("characters.get", { id: (result.characterId ?? result.id) as string });
    };
    expect((await send("y".repeat(5000))).looks).toHaveLength(2000);
    expect((await send({ not: "text" })).looks).toBe("");
  });

  it("keeps a persona's looks, and leaves it alone when a save doesn't mention it", async () => {
    const { engine } = await setup();
    const { id } = await engine.request("personas.save", {
      name: "Pat",
      description: "A traveler",
      looks: "Freckles",
    });
    await engine.request("personas.save", { id, name: "Pat", description: "A wanderer" });
    expect(await engine.request("personas.list")).toEqual([
      expect.objectContaining({ id, description: "A wanderer", looks: "Freckles" }),
    ]);
    await engine.request("personas.save", { id, name: "Pat", description: "x", looks: "" });
    expect((await engine.request("personas.list"))[0]?.looks).toBe("");
  });

  it("survives a backup and restore, with a picture row", async () => {
    const one = await setup();
    const { id: characterId } = await one.engine.request(
      "characters.save",
      person("Mira", { looks: "Silver braid" }),
    );
    const { id: personaId } = await one.engine.request("personas.save", {
      name: "Pat",
      description: "d",
      looks: "Freckles",
    });
    const store = new Store(one.platform.db);
    const hash = await addFile(store, one.platform, 9);
    await store.batch([pictureRow(store, hash, { characterId })]);
    const backup = await one.engine.request("backup.create");

    const two = await setup();
    const seen = await two.engine.request("backup.inspect", { file: backup.content });
    expect((await two.engine.request("backup.restore", { id: seen.id })).status).toBe("ready");
    expect((await two.engine.request("characters.get", { id: characterId })).looks).toBe(
      "Silver braid",
    );
    expect((await two.engine.request("personas.list"))[0]).toMatchObject({
      id: personaId,
      looks: "Freckles",
    });
    const listed = await two.engine.request("pictures.list", { characterId });
    expect(listed).toEqual([
      expect.objectContaining({
        hash,
        kind: "portrait",
        request: expect.objectContaining({ prompt: "ZEBRA-PICTURE-PROMPT" }),
      }),
    ]);
    expect(await two.platform.files.get(hash)).toBeDefined();
  });
});

describe("deleting what pictures belong to", () => {
  async function story() {
    const s = await setup();
    const chatId = await tale(s.engine, "Mira");
    const store = new Store(s.platform.db);
    const message = (
      await store.one<{ id: string }>("SELECT id FROM messages WHERE chatId = ? LIMIT 1", [chatId])
    )?.id as string;
    const hash = await addFile(store, s.platform, 3);
    return { ...s, store, chatId, message, hash };
  }

  it("deletes a story's pictures with it", async () => {
    const { store, chatId, message, hash } = await story();
    await store.batch([pictureRow(store, hash, { chatId, messageId: message })]);
    await deleteChat(store, chatId);
    expect(await count(store, "pictures")).toBe(0);
  });

  it("deletes a character's and a persona's portraits with them", async () => {
    const { engine, store, hash } = await story();
    const { id: characterId } = await engine.request("characters.save", person("Other"));
    const { id: personaId } = await engine.request("personas.save", {
      name: "Pat",
      description: "",
    });
    await store.batch([
      pictureRow(store, hash, { characterId }),
      pictureRow(store, hash, { personaId }),
    ]);
    await engine.request("characters.delete", { id: characterId });
    expect(await count(store, "pictures")).toBe(1);
    await engine.request("personas.delete", { id: personaId });
    expect(await count(store, "pictures")).toBe(0);
  });

  it("deletes a message's pictures, unless the original is kept", async () => {
    const { store, chatId, message, hash } = await story();
    await store.batch([pictureRow(store, hash, { chatId, messageId: message })]);
    await deleteMessage(store, chatId, message, { keepOriginal: true });
    expect(await count(store, "pictures")).toBe(1);
    await restoreOriginal(store, chatId, message);
    expect(await count(store, "pictures")).toBe(1);
    await deleteMessage(store, chatId, message);
    expect(await count(store, "pictures")).toBe(0);
  });

  it("hides pictures of a deleted message, and brings them back on restore", async () => {
    const { engine, store, chatId, message, hash } = await story();
    await store.batch([pictureRow(store, hash, { chatId, messageId: message })]);
    expect(await engine.request("pictures.list", { messageIds: [message] })).toHaveLength(1);
    await deleteMessage(store, chatId, message, { keepOriginal: true });
    expect(await engine.request("pictures.list", { messageIds: [message] })).toEqual([]);
    await restoreOriginal(store, chatId, message);
    expect(await engine.request("pictures.list", { messageIds: [message] })).toHaveLength(1);
  });

  it("refuses a picture row for a message of another story", async () => {
    const { store, message, hash } = await story();
    await expect(
      store.batch([pictureRow(store, hash, { chatId: "nope", messageId: message })]),
    ).rejects.toBeDefined();
  });
});

describe("picture requests", () => {
  it("asks for exactly one way to look pictures up", async () => {
    const { engine } = await setup();
    await expect(engine.request("pictures.list", {})).rejects.toMatchObject({ code: "INVALID" });
    expect(await engine.request("pictures.list", { messageIds: [] })).toEqual([]);
  });

  it("removes one picture", async () => {
    const { engine, platform } = await setup();
    const store = new Store(platform.db);
    const { id: characterId } = await engine.request("characters.save", person("Mira"));
    const hash = await addFile(store, platform, 4);
    await store.batch([pictureRow(store, hash, { characterId })]);
    const [row] = await engine.request("pictures.list", { characterId });
    await engine.request("pictures.remove", { id: row?.id as string });
    expect(await engine.request("pictures.list", { characterId })).toEqual([]);
  });

  it("uses a picture as a portrait, and as the face in stories", async () => {
    const { engine, platform } = await setup();
    const store = new Store(platform.db);
    const chatId = await tale(engine, "Mira");
    const { id: characterId } = await engine
      .request("characters.list")
      .then((list) => list[0] as { id: string });
    const hash = await addFile(store, platform, 5);
    await store.batch([pictureRow(store, hash, { characterId })]);
    const [row] = await engine.request("pictures.list", { characterId });
    const used = await engine.request("pictures.usePortrait", {
      id: row?.id as string,
      characterId,
    });
    expect((await engine.request("characters.get", { id: characterId })).avatarHash).toBe(
      used.hash,
    );
    expect(
      await store.all("SELECT avatarHash FROM chat_participants WHERE characterId = ?", [
        characterId,
      ]),
    ).toEqual([{ avatarHash: used.hash }]);
    const { id: personaId } = await engine.request("personas.save", {
      name: "Pat",
      description: "",
    });
    const forPersona = await engine.request("pictures.usePortrait", {
      id: row?.id as string,
      personaId,
    });
    expect((await engine.request("personas.list"))[0]?.avatarHash).toBe(forPersona.hash);
    await expect(
      engine.request("pictures.usePortrait", { id: row?.id as string }),
    ).rejects.toMatchObject({ code: "INVALID" });
    expect(chatId).toBeTruthy();
  });
});

describe("the story AI never sees made pictures", () => {
  it("leaves a picture row out of the prompt", async () => {
    const { engine, platform, ai } = await connected();
    const store = new Store(platform.db);
    const chatId = await tale(engine, "Mira");
    const message = (
      await store.one<{ id: string }>("SELECT id FROM messages WHERE chatId = ?", [chatId])
    )?.id as string;
    const hash = await addFile(store, platform, 6);
    await store.batch([pictureRow(store, hash, { chatId, messageId: message })]);
    ai.next(["Fine."]);
    await say(engine, chatId, "Hello there");
    const sent = JSON.stringify(ai.requests.at(-1)?.body);
    expect(sent).toContain("Hello there");
    expect(sent).not.toContain("ZEBRA-PICTURE-PROMPT");
    expect(sent).not.toContain("image_url");
    expect(sent).not.toContain(hash);
  });
});
