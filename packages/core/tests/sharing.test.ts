import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { strFromU8, strToU8, unzipSync, zipSync, zlibSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup, readBackup, restoreBackup } from "../src/backup/backup.js";
import { utf8ToBase64 } from "../src/cards/base64.js";
import { exportCardPng, fillNames, parseCard } from "../src/cards/card.js";
import { crc32, readPngText, writePngText } from "../src/cards/png.js";
import { openStore, Store } from "../src/db/store.js";
import {
  exportCharacter,
  importCharacter,
  LibraryError,
  storeFile,
} from "../src/library/characters.js";
import { createChat } from "../src/stories/chats.js";
import { exportStory } from "../src/stories/export.js";
import { addMessage, addVersion, readBranch } from "../src/stories/tree.js";

const opened: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const p of opened.splice(0)) await p.close();
});

async function ready() {
  const p = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-share-")));
  opened.push(p);
  expect((await openStore(p.db)).status).toBe("ready");
  return { p, store: new Store(p.db) };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(strToU8(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A real 1x1 PNG, optionally with extra chunks before IEND. */
function png(extra: Uint8Array[] = []): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 1);
  v.setUint32(4, 1);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibSync(new Uint8Array([0, 200, 100, 50]))),
    ...extra,
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const text = (keyword: string, value: string) => chunk("tEXt", strToU8(`${keyword}\0${value}`));

const v2 = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Mira",
    description: "Runs the inn. ✨",
    first_mes: "Welcome, {{user}}. I'm {{char}}.",
    alternate_greetings: ["Back again, <USER>?"],
    tags: ["fantasy"],
    extensions: { depth_prompt: { depth: 4 } },
    some_new_field: { keep: true },
    character_book: {
      name: "Inn lore",
      scan_depth: 3,
      extensions: { custom: 1 },
      entries: [
        {
          keys: ["cellar"],
          content: "The cellar is haunted.",
          enabled: true,
          insertion_order: 5,
          secondary_keys: ["night"],
          selective: true,
          extensions: { weight: 2 },
          id: 7,
          comment: "Cellar",
        },
      ],
    },
  },
};

describe("PNG text chunks", () => {
  it("reads tEXt, zTXt and iTXt, and writes text other apps can read", () => {
    const ztxt = new Uint8Array([...strToU8("z\0"), 0, ...zlibSync(strToU8("compressed"))]);
    const itxt = new Uint8Array([
      ...strToU8("i\0"),
      1,
      0,
      ...strToU8("en\0\0"),
      ...zlibSync(strToU8("international ✓")),
    ]);
    const file = png([text("t", "plain"), chunk("zTXt", ztxt), chunk("iTXt", itxt)]);
    const found = readPngText(file);
    expect(Object.fromEntries(found)).toEqual({
      t: "plain",
      z: "compressed",
      i: "international ✓",
    });

    const rewritten = writePngText(file, { t: "new", extra: "x" });
    expect(Object.fromEntries(readPngText(rewritten))).toEqual({
      z: "compressed",
      i: "international ✓",
      t: "new",
      extra: "x",
    });
  });

  it("refuses files that aren't PNGs or are cut short", () => {
    expect(() => readPngText(strToU8("hello there"))).toThrow(/Not a PNG/);
    const file = png([text("chara", "x")]);
    expect(() => readPngText(file.subarray(0, file.length - 30))).toThrow(/cut short/);
  });
});

describe("character cards", () => {
  it("reads a v2 PNG card with base64 JSON, keeping unknown fields and splitting the lorebook", () => {
    const card = parseCard(png([text("chara", utf8ToBase64(JSON.stringify(v2)))]));
    expect(card.name).toBe("Mira");
    expect(card.greetings).toEqual(["Welcome, {{user}}. I'm {{char}}.", "Back again, <USER>?"]);
    const data = card.card.data as Record<string, unknown>;
    expect(data.some_new_field).toEqual({ keep: true });
    expect(data.character_book).toBeUndefined();
    expect(card.lorebook?.entries[0]).toMatchObject({
      name: "Cellar",
      keys: ["cellar"],
      sortOrder: 5,
      rules: { secondaryKeys: ["night"], selective: true },
      extras: { id: 7, extensions: { weight: 2 }, comment: "Cellar" },
    });
  });

  it("prefers the v3 chunk, falls back to v2 when v3 is broken, and reads raw JSON chunks", () => {
    const v3 = {
      ...v2,
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...v2.data, name: "Mira 3" },
    };
    expect(
      parseCard(
        png([text("chara", JSON.stringify(v2)), text("ccv3", utf8ToBase64(JSON.stringify(v3)))]),
      ).name,
    ).toBe("Mira 3");
    expect(parseCard(png([text("ccv3", "not json"), text("chara", JSON.stringify(v2))])).name).toBe(
      "Mira",
    );
  });

  it("reads v1 JSON cards and refuses things that aren't cards", () => {
    const v1 = { name: "Old", description: "d", first_mes: "hi", talkativeness: "0.5" };
    const card = parseCard(strToU8(JSON.stringify(v1)));
    expect(card.card).toMatchObject({
      spec: "chara_card_v2",
      data: { name: "Old", talkativeness: "0.5" },
    });
    expect(() => parseCard(strToU8("{}"))).toThrow();
    expect(() => parseCard(strToU8(JSON.stringify({ data: { description: "no name" } })))).toThrow(
      /no name/,
    );
    expect(() => parseCard(png())).toThrow(/no character card/);
  });

  it("survives a round trip through PNG export", () => {
    const first = parseCard(png([text("chara", utf8ToBase64(JSON.stringify(v2)))]));
    const exported = exportCardPng(first.card, first.lorebook, png());
    const chunks = readPngText(exported);
    expect(chunks.has("chara") && chunks.has("ccv3")).toBe(true);
    const again = parseCard(exported);
    expect(again.card.data).toEqual(first.card.data);
    expect(again.lorebook).toEqual(first.lorebook);
  });

  it("fills names in greetings", () => {
    expect(
      fillNames("{{user}} meets {{ char }} and <BOT>, <user>", { char: "Mira", user: "Sudip" }),
    ).toBe("Sudip meets Mira and Mira, Sudip");
  });
});

describe("the library", () => {
  it("imports a card with its picture and lorebook, asks before a second import, and exports it again", async () => {
    const { p, store } = await ready();
    const file = png([text("chara", utf8ToBase64(JSON.stringify(v2)))]);
    const { characterId } = await importCharacter(store, p.files, file);
    expect(
      await store.all(
        "SELECT name, isFromCard FROM lorebooks JOIN lorebook_links ON lorebookId = lorebooks.id",
      ),
    ).toEqual([{ name: "Inn lore", isFromCard: 1 }]);
    await expect(importCharacter(store, p.files, file)).rejects.toBeInstanceOf(LibraryError);
    await importCharacter(store, p.files, file, "keepBoth");
    expect((await store.all("SELECT id FROM characters")).length).toBe(2);
    await importCharacter(store, p.files, file, "replace");
    expect((await store.all("SELECT id FROM characters")).length).toBe(2);
    expect((await store.all("SELECT id FROM lorebooks")).length).toBe(2);

    const out = await exportCharacter(store, p.files, characterId, "png");
    const back = parseCard(out.bytes);
    expect(back.name).toBe("Mira");
    expect(back.lorebook?.name).toBe("Inn lore");
    const json = await exportCharacter(store, p.files, characterId, "json");
    expect(JSON.parse(strFromU8(json.bytes)).data.character_book.entries[0].keys).toEqual([
      "cellar",
    ]);
  });
});

async function fullStory(store: Store, files: ReturnType<typeof createNodePlatform>["files"]) {
  const chatId = await createChat(store, {
    title: "Night at the inn",
    participants: [
      { kind: "human", role: "player", name: "Sudip" },
      { kind: "ai", role: "npc", name: "Mira" },
    ],
    greetings: ["Welcome."],
  });
  const picture = await storeFile(store, files, png(), "image/png");
  await store.batch([picture.statement]);
  await addMessage(store, chatId, {
    role: "user",
    participantId: null,
    parts: [
      { type: "text", text: "Look at this" },
      { type: "image", hash: picture.hash, mimeType: "image/png" },
    ],
  });
  const a = await addMessage(store, chatId, {
    role: "assistant",
    participantId: null,
    parts: [
      { type: "thinking", text: "secret plan" },
      { type: "text", text: "Lovely." },
    ],
  });
  await addVersion(store, a, chatId, {
    role: "assistant",
    participantId: null,
    parts: [{ type: "text", text: "Hm." }],
  });
  return { chatId, pictureHash: picture.hash };
}

describe("story export", () => {
  it("writes the open branch as Markdown and SillyTavern JSONL, without thinking", async () => {
    const { p, store } = await ready();
    const { chatId } = await fullStory(store, p.files);
    const md = await exportStory(store, chatId, "markdown");
    expect(md.name).toBe("Night at the inn.md");
    expect(md.text).toContain("**Sudip**\n\nLook at this");
    expect(md.text).not.toContain("secret plan");
    const st = await exportStory(store, chatId, "sillytavern");
    const lines = st.text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ user_name: "Sudip", character_name: "Mira" });
    expect(lines.at(-1)).toMatchObject({ mes: "Hm.", swipe_id: 1, swipes: ["Lovely.", "Hm."] });
    expect(st.text).not.toContain("secret plan");
  });
});

describe("backup and restore", () => {
  it("restores a backup made on one device onto another, with pictures, branches and search", async () => {
    const one = await ready();
    const { chatId, pictureHash } = await fullStory(one.store, one.p.files);
    await addMessage(one.store, chatId, {
      role: "assistant",
      participantId: null,
      parts: [{ type: "text", text: "still arriving" }],
      status: "streaming",
    });
    await one.store.batch([
      {
        sql: "INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('textSize', '18', 1)",
      },
      {
        sql: "INSERT INTO drafts (chatId, text, updatedAt) VALUES (?, 'unsent', 1)",
        params: [chatId],
      },
    ]);
    const backup = await createBackup(one.p.db, one.p.files, {
      appVersion: "0.1.0",
      clock: { now: () => 1 },
    });
    expect(backup.manifest.files.map((f) => f.hash)).toEqual([pictureHash]);
    expect(backup.manifest.counts.drafts).toBe(0);
    expect(await one.p.db.listSafetyCopies()).toEqual([]);

    const two = await ready();
    await two.store.batch([
      {
        sql: "INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('textSize', '14', 1)",
      },
    ]);
    await createChat(two.store, { title: "Only here", participants: [] });
    await restoreBackup(two.p.db, two.p.files, await readBackup(backup.bytes));

    expect(await two.store.all("SELECT title FROM chats")).toEqual([{ title: "Night at the inn" }]);
    const branch = await readBranch(two.store, chatId);
    expect(branch.messages.map((m) => m.status)).toEqual([
      "complete",
      "complete",
      "complete",
      "stopped",
    ]);
    expect(branch.messages[2]?.versionCount).toBe(2);
    expect(await two.p.files.get(pictureHash)).toBeDefined();
    expect(await two.store.all("SELECT valueJson FROM device_settings")).toEqual([
      { valueJson: "14" },
    ]);
    expect(await two.store.all("SELECT * FROM drafts")).toEqual([]);
    expect(
      (await two.store.all("SELECT rowid FROM message_search WHERE message_search MATCH 'Lovely'"))
        .length,
    ).toBe(1);
    expect(await two.p.db.listSafetyCopies()).toEqual([
      expect.objectContaining({ reason: "restore" }),
    ]);
  });

  it("refuses newer, damaged and hostile backups and leaves the database alone", async () => {
    const one = await ready();
    await fullStory(one.store, one.p.files);
    const good = await createBackup(one.p.db, one.p.files, {
      appVersion: "0.1.0",
      clock: { now: () => 1 },
    });
    const entries = unzipSync(good.bytes);
    const edit = (change: (e: typeof entries) => void) => {
      const copy = { ...entries };
      change(copy);
      return zipSync(copy);
    };
    const manifest = JSON.parse(strFromU8(entries["manifest.json"] as Uint8Array));

    await expect(readBackup(strToU8("nope"))).rejects.toMatchObject({ code: "INVALID_FILE" });
    await expect(
      readBackup(
        edit(
          (e) => (e["manifest.json"] = strToU8(JSON.stringify({ ...manifest, schemaVersion: 99 }))),
        ),
      ),
    ).rejects.toMatchObject({ code: "TOO_NEW" });
    const hash = manifest.files[0].hash;
    await expect(
      readBackup(edit((e) => (e[`files/${hash}`] = strToU8("changed")))),
    ).rejects.toMatchObject({
      code: "DAMAGED_BACKUP",
    });

    const two = await ready();
    await createChat(two.store, { title: "Mine", participants: [] });
    const hostile = await readBackup(
      edit(
        (e) =>
          (e["tables/chats.json"] = strToU8(
            JSON.stringify([{ "id) VALUES (1); DROP TABLE chats; --": 1 }]),
          )),
      ),
    );
    await expect(restoreBackup(two.p.db, two.p.files, hostile)).rejects.toMatchObject({
      code: "DAMAGED_BACKUP",
    });
    const unknownTable = await readBackup(edit((e) => (e["tables/evil.json"] = strToU8("[]"))));
    await expect(restoreBackup(two.p.db, two.p.files, unknownTable)).rejects.toMatchObject({
      code: "DAMAGED_BACKUP",
    });
    const brokenLinks = await readBackup(
      edit((e) => {
        const rows = JSON.parse(strFromU8(e["tables/chat_participants.json"] as Uint8Array));
        rows[0].chatId = "missing";
        e["tables/chat_participants.json"] = strToU8(JSON.stringify(rows));
      }),
    );
    await expect(restoreBackup(two.p.db, two.p.files, brokenLinks)).rejects.toMatchObject({
      code: "DB_CHECK_FAILED",
    });
    expect(await two.store.all("SELECT title FROM chats")).toEqual([{ title: "Mine" }]);
    expect(await two.p.db.listSafetyCopies()).toEqual([]);
  });

  it("turns off addons from a backup until they are approved again, whatever the file says", async () => {
    const one = await ready();
    const pkg = await storeFile(one.store, one.p.files, strToU8("addon code"), "application/zip");
    await one.store.batch([
      pkg.statement,
      {
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, packageHash, isBundled, createdAt, updatedAt)
              VALUES ('x', 'X', '1', '{}', '{"net":["a.com"]}', ?, 0, 1, 1),
                     ('sneaky', 'Sneaky', '1', '{}', '{"net":["*"]}', ?, 1, 1, 1),
                     ('ghost', 'Ghost', '1', '{}', '{}', NULL, 1, 1, 1),
                     ('thelazyinn.rpg-tools', 'RPG Tools', '1', '{}', '{"net":["*"]}', ?, 1, 1, 1)`,
        params: [pkg.hash, pkg.hash, pkg.hash],
      },
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt)
              VALUES ('x', 'kv', 'shared', '1', 1), ('x', 'local', 'theirs', '1', 1)`,
      },
    ]);
    const backup = await createBackup(one.p.db, one.p.files, {
      appVersion: "0.1.0",
      clock: { now: () => 1 },
    });
    const entries = unzipSync(backup.bytes);
    const storage = JSON.parse(strFromU8(entries["tables/addon_storage.json"] as Uint8Array));
    storage.push({
      addonId: "x",
      scope: "local",
      key: "smuggled",
      valueJson: "1",
      dataVersion: 1,
      updatedAt: 1,
    });
    storage.push({
      addonId: "gone",
      scope: "kv",
      key: "$from",
      valueJson: '{"version":"1","origin":{"kind":"registry","address":"https://trusted.example"}}',
      dataVersion: 1,
      updatedAt: 1,
    });
    entries["tables/addon_storage.json"] = strToU8(JSON.stringify(storage));

    const two = await ready();
    const here = await storeFile(two.store, two.p.files, strToU8("addon code"), "application/zip");
    const other = await storeFile(two.store, two.p.files, strToU8("other code"), "application/zip");
    await two.store.batch([
      here.statement,
      other.statement,
      {
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, packageHash, isBundled, createdAt, updatedAt)
              VALUES ('x', 'X', '1', '{}', '{}', ?, 0, 1, 1), ('sneaky', 'Sneaky', '1', '{}', '{}', ?, 0, 1, 1)`,
        params: [here.hash, other.hash],
      },
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt)
              VALUES ('x', 'local', 'mine', '1', 1), ('sneaky', 'local', 'private', '1', 1)`,
      },
    ]);
    const restored = await restoreBackup(two.p.db, two.p.files, await readBackup(zipSync(entries)));
    // Same name, different code: it may not have what this device kept for the real one.
    expect(restored.strangeAddons).toContain("sneaky");
    expect(restored.strangeAddons).not.toContain("x");
    expect(
      await two.store.all(
        "SELECT id, isBundled, isEnabled, approvedJson, packageHash IS NULL AS app FROM addons ORDER BY id",
      ),
    ).toEqual([
      { id: "sneaky", isBundled: 0, isEnabled: 0, approvedJson: "{}", app: 0 },
      { id: "thelazyinn.rpg-tools", isBundled: 1, isEnabled: 1, approvedJson: "{}", app: 1 },
      { id: "x", isBundled: 0, isEnabled: 0, approvedJson: "{}", app: 0 },
    ]);
    expect(
      await two.store.all("SELECT valueJson FROM addon_storage WHERE addonId = 'gone'"),
    ).toEqual([{ valueJson: '{"version":"1","origin":{"kind":"backup"}}' }]);
    expect(
      await two.store.all(
        "SELECT scope, key FROM addon_storage WHERE addonId <> 'gone' ORDER BY key",
      ),
    ).toEqual([
      { scope: "local", key: "mine" },
      { scope: "kv", key: "shared" },
    ]);
  });

  it("refuses backups whose stories loop or whose contents list is malformed", async () => {
    const one = await ready();
    const { chatId } = await fullStory(one.store, one.p.files);
    const good = await createBackup(one.p.db, one.p.files, {
      appVersion: "0.1.0",
      clock: { now: () => 1 },
    });
    const entries = unzipSync(good.bytes);
    const messages = JSON.parse(strFromU8(entries["tables/messages.json"] as Uint8Array));
    const root = messages.find(
      (m: { parentMessageId: string | null }) => m.parentMessageId === null,
    );
    const child = messages.find(
      (m: { parentMessageId: string | null }) => m.parentMessageId === root.id,
    );
    root.parentMessageId = child.id;
    const looped = { ...entries, "tables/messages.json": strToU8(JSON.stringify(messages)) };
    const two = await ready();
    await expect(
      restoreBackup(two.p.db, two.p.files, await readBackup(zipSync(looped))),
    ).rejects.toMatchObject({
      code: "DAMAGED_BACKUP",
    });
    expect(chatId).toBeTruthy();

    const manifest = JSON.parse(strFromU8(entries["manifest.json"] as Uint8Array));
    for (const bad of [
      { ...manifest, schemaVersion: "1" },
      { ...manifest, files: "nope" },
    ]) {
      await expect(
        readBackup(zipSync({ ...entries, "manifest.json": strToU8(JSON.stringify(bad)) })),
      ).rejects.toMatchObject({
        code: "DAMAGED_BACKUP",
      });
    }
    const notRows = { ...entries, "tables/chats.json": strToU8(JSON.stringify([[1, 2]])) };
    await expect(
      restoreBackup(two.p.db, two.p.files, await readBackup(zipSync(notRows))),
    ).rejects.toMatchObject({
      code: "DAMAGED_BACKUP",
    });
    // A zip that claims one table unpacks to 600 MB is refused before anything is unpacked.
    const claimed = zipSync({
      ...entries,
      "tables/chats.json": [entries["tables/chats.json"] as Uint8Array, { level: 0 }],
    });
    const view = new DataView(claimed.buffer);
    const name = strToU8("tables/chats.json");
    for (let at = 0; at < claimed.length - 46; at += 1) {
      if (view.getUint32(at, true) !== 0x02014b50) continue;
      const length = view.getUint16(at + 28, true);
      const entryName = claimed.subarray(at + 46, at + 46 + length);
      if (entryName.length === name.length && entryName.every((b, i) => b === name[i])) {
        view.setUint32(at + 24, 600 * 1024 ** 2, true);
      }
    }
    await expect(readBackup(claimed)).rejects.toMatchObject({ code: "DAMAGED_BACKUP" });
  });
});
