/** Which items each action marks as changed, and that every table is described. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { install, isInstalled } from "knapsync";
import { describe, expect, it } from "vitest";
import { SCHEMA_V4 } from "../src/db/schema.js";
import { MIGRATIONS, openStore, SCHEMA_VERSION, Store } from "../src/db/store.js";
import { newId } from "../src/ids.js";
import type { Engine } from "../src/index.js";
import { StoryTree } from "../src/stories/tree.js";
import {
  DEVICE_LOOK_SETTINGS,
  FILE_TABLE,
  LOCAL_COLUMNS,
  LOCAL_TABLES,
  syncKinds,
} from "../src/sync/kinds.js";
import { syncDatabase } from "../src/sync/sync.js";
import { connected, ended, PNG, person, say, setup, tale } from "./engine-setup.js";

const kinds = syncKinds(() => newId(Date.now()), { isLocalSynced: true });

type Started = Awaited<ReturnType<typeof setup>>;

async function syncOn(s: Started) {
  await install(syncDatabase(s.platform.db), kinds);
  await s.engine.request("app.takeOver");
}

/** The items changed since the last look, without their ids when `short`. */
async function marked(s: Started): Promise<string[]> {
  const rows = await s.platform.db.query(
    "main",
    "SELECT DISTINCT item FROM knapsync_pending ORDER BY item",
  );
  await s.platform.db.batch("main", [{ sql: "DELETE FROM knapsync_pending" }]);
  return rows.map((row) => String(row.item));
}

const sorted = (...items: string[]) => items.sort();

async function ids(s: Started, sql: string): Promise<string[]> {
  return (await s.platform.db.query("main", sql)).map((row) => String(row.id));
}

async function synced() {
  const s = await connected();
  await syncOn(s);
  await marked(s);
  return s;
}

const book = {
  name: "Realm",
  description: "",
  isGlobal: false,
  isEnabled: true,
  scanDepth: null,
  tokenBudget: null,
  recursiveScanning: false,
  entries: [
    { name: "Gate", content: "Old.", keys: ["gate"], isEnabled: true, rules: {}, priority: 0 },
  ],
};

describe("what syncs", () => {
  it("describes every table and column, or says it stays on the device", async () => {
    const { platform } = await setup();
    const tables = (
      await platform.db.query(
        "main",
        `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE 'message_search%' ORDER BY name`,
      )
    ).map((row) => String(row.name));
    const described = new Map<string, Set<string>>();
    for (const kind of kinds) {
      for (const table of kind.tables) {
        const columns = described.get(table.table) ?? new Set<string>();
        described.set(table.table, columns);
        for (const column of [
          ...table.key,
          ...table.columns,
          ...(table.position ?? []),
          ...(table.stamp ?? []),
          ...Object.keys(table.fill ?? {}),
        ]) {
          columns.add(column);
        }
      }
    }
    described.set(FILE_TABLE.table, new Set([FILE_TABLE.hash, ...FILE_TABLE.columns]));
    const missing: string[] = [];
    const unknown: string[] = [];
    for (const table of tables) {
      if ((LOCAL_TABLES as readonly string[]).includes(table)) continue;
      const columns = (await platform.db.query("main", `PRAGMA table_info("${table}")`)).map((c) =>
        String(c.name),
      );
      const known = new Set([...(described.get(table) ?? []), ...(LOCAL_COLUMNS[table] ?? [])]);
      missing.push(...columns.filter((c) => !known.has(c)).map((c) => `${table}.${c}`));
      unknown.push(...[...known].filter((c) => !columns.includes(c)).map((c) => `${table}.${c}`));
    }
    expect(missing).toEqual([]);
    expect(unknown).toEqual([]);
    expect([...described.keys()].filter((table) => !tables.includes(table))).toEqual([]);
  });

  it("knows which settings are shared, so a new one is decided on", async () => {
    const { engine } = await setup();
    await engine.request("settings.set", {});
    const settings = await engine.request("settings.get");
    const device = [
      "uiScale",
      "textSize",
      "lineHeight",
      "paragraphGap",
      "conversationWidth",
      "revealLook",
      "streamReveal",
      "vibration",
      "acceptedNotice",
      "showMatureContent",
      "autoLoadCardImages",
      "finishedSetup",
      "lastBackupAt",
      "notifyReplies",
      "checkUpdates",
      "closeToTray",
      "readingControls",
      "waveLook",
      "talkSounds",
      "soundsKept",
    ];
    const shared = Object.keys(settings).filter((key) => !device.includes(key));
    // A new shared setting syncs. If it is about how the app looks, add it to the list instead.
    expect(shared.filter((k) => !(DEVICE_LOOK_SETTINGS as readonly string[]).includes(k))).toEqual([
      "mainModel",
      "helperModel",
      "decisionModel",
      "titleModel",
      "tidyModel",
      "checkCards",
      "setUpStories",
      "defaultPresetId",
      "defaultPersonaId",
      "autoTitles",
      "addonOrder",
      "takeoverAddonId",
      "loreIsOn",
      "loreDepth",
      "loreWholeWords",
      "rememberStories",
      "memoryModel",
      "memoryCostAccepted",
      "pictureWriterModel",
      "picturePainter",
      "pictureSize",
      "pictureStyle",
      "aiPictureRate",
      "speechModel",
      "speechVoices",
      "speechSpeed",
      "voiceLanguage",
      "oneVoice",
      "readOnlyDialogue",
      "readingStyle",
      "scriptModel",
      "dictationModel",
      "wordsModel",
      "dictationWords",
      "groupReplies",
      "readReplies",
      "talkModel",
      "talkSpeechModel",
      "talkDictationModel",
      "talkNarrator",
      "talkShowsNarrator",
      "talkBackdrop",
      "talkPainter",
      "talkSendsItself",
      "talkSoundscape",
      "backgroundLevel",
      "effectLevel",
      "soundSections",
    ]);
    for (const key of DEVICE_LOOK_SETTINGS) expect(shared).toContain(key);
  });
});

describe("noting changes", () => {
  it("does nothing until sync is set up", async () => {
    const s = await setup();
    await s.engine.request("characters.save", person("Mara"));
    expect(await isInstalled(syncDatabase(s.platform.db))).toBe(false);
  });

  it("marks nothing when the app starts, also after an update refreshed what comes with it", async () => {
    const s = await synced();
    await s.platform.db.batch("main", [
      { sql: "UPDATE knapsync_state SET recording = 0" },
      { sql: "UPDATE presets SET contentHash = 'old' WHERE isBuiltIn = 1" },
      { sql: "UPDATE themes SET themeJson = '{}' WHERE isBuiltIn = 1" },
      { sql: "UPDATE addons SET version = '0.0.0' WHERE isBundled = 1" },
      { sql: "UPDATE knapsync_state SET recording = 1" },
    ]);
    await s.engine.request("app.takeOver");
    expect(await marked(s)).toEqual([]);
  });

  it("marks only the character when one in two stories is renamed", async () => {
    const s = await connected();
    await tale(s.engine, "Ada");
    const [character] = await s.engine.request("characters.list");
    const id = character?.id ?? "";
    await s.engine.request("chats.create", { characterIds: [id] });
    await syncOn(s);
    await s.engine.request("characters.save", { ...person("Ada the Second"), id });
    expect(await marked(s)).toEqual([`character:${id}`]);
    const names = await s.platform.db.query(
      "main",
      "SELECT DISTINCT name FROM chat_participants WHERE characterId = ?",
      [id],
    );
    expect(names).toEqual([{ name: "Ada the Second" }]);
    await s.engine.request("characters.delete", { id });
    expect(await marked(s)).toEqual([`character:${id}`]);
  });

  it("marks the story for what happens in it, and nothing else", async () => {
    const s = await synced();
    const { engine, ai } = s;
    const chatId = await tale(engine, "Ada");
    const story = `story:${chatId}`;
    const [character] = await ids(s, "SELECT id FROM characters");
    expect(await marked(s)).toEqual(sorted(`character:${character}`, story));

    await engine.request("chats.open", { id: chatId });
    await engine.request("chats.show", { id: chatId });
    await engine.request("chats.list", {});
    await engine.request("draft.save", { chatId, text: "half a thought", files: [] });
    expect(await marked(s)).toEqual([]);

    ai.next(["Hello."]);
    await say(engine, chatId, "Good evening.");
    const usage = (await ids(s, "SELECT id FROM usage_log")).map((id) => `usage:${id}`);
    expect(await marked(s)).toEqual(sorted(story, ...usage));

    const page = await engine.request("chats.open", { id: chatId });
    const messageId = page.messages.at(-1)?.id ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: "Hello there." });
    expect(await marked(s)).toEqual([story]);
    await engine.request("messages.delete", { chatId, messageId });
    expect(await marked(s)).toEqual([story]);
    await engine.request("chats.update", { id: chatId, title: "Evening" });
    expect(await marked(s)).toEqual([story]);
    await engine.request("notes.save", { chatId, text: "It is raining." });
    expect(await marked(s)).toEqual([story]);
    const [ai1] = page.cast.filter((p) => p.kind === "ai");
    await engine.request("cast.update", { chatId, id: ai1?.id ?? "", isMuted: true });
    expect(await marked(s)).toEqual([story]);
    await engine.request("cast.remove", { chatId, id: ai1?.id ?? "" });
    expect(await marked(s)).toEqual([story]);
    await engine.request("cast.add", { chatId, characterId: character ?? "" });
    expect(await marked(s)).toEqual([story]);

    await engine.request("chats.delete", { ids: [chatId] });
    expect(await marked(s)).toEqual([story]);
  });

  it("marks a swipe as a change of position only", async () => {
    const s = await connected();
    const chatId = await tale(s.engine, "Ada");
    await syncOn(s);
    const page = await s.engine.request("chats.open", { id: chatId });
    const [other] = (await ids(s, "SELECT id FROM messages ORDER BY createdAt, id")).slice(1);
    expect(page.messages).toHaveLength(1);
    await s.engine.request("messages.select", { chatId, messageId: other ?? "" });
    const rows = await s.platform.db.query("main", "SELECT DISTINCT part FROM knapsync_pending");
    expect(rows).toEqual([{ part: "position" }]);
  });

  it("marks each thing in the library as its own item", async () => {
    const s = await synced();
    const { engine } = s;

    const { id: persona } = await engine.request("personas.save", {
      name: "Rowan",
      description: "",
    });
    await engine.request("settings.set", { defaultPersonaId: persona });
    expect(await marked(s)).toEqual(sorted(`persona:${persona}`, "setting:defaultPersonaId"));
    await engine.request("personas.delete", { id: persona });
    expect(await marked(s)).toEqual(sorted(`persona:${persona}`, "setting:defaultPersonaId"));

    const builtIn = (await engine.request("presets.list")).find((p) => p.isBuiltIn);
    const { preset } = await engine.request("presets.get", { id: builtIn?.id ?? "" });
    const { id: presetId } = await engine.request("presets.save", {
      preset: { ...preset, id: "mine", name: "Mine" },
    });
    expect(await marked(s)).toEqual([`preset:${presetId}`]);
    await engine.request("presets.saveDefaults", { id: builtIn?.id ?? "", values: { a: "b" } });
    expect(await marked(s)).toEqual([`presetDefaults:${builtIn?.id}`]);
    const { id: character } = await engine.request("characters.save", person("Ada"));
    const { id: chatId } = await engine.request("chats.create", { characterIds: [character] });
    await engine.request("chats.update", { id: chatId, presetId });
    await engine.request("settings.set", { defaultPresetId: presetId });
    await marked(s);
    await engine.request("presets.delete", { id: presetId });
    expect(await marked(s)).toEqual(sorted(`preset:${presetId}`, "setting:defaultPresetId"));

    const { id: lorebook } = await engine.request("lorebooks.save", book);
    expect(await marked(s)).toEqual([`lorebook:${lorebook}`]);
    await engine.request("lorebooks.setLinks", { id: lorebook, characterIds: [character] });
    expect(await marked(s)).toEqual([`link:${lorebook}//${character}`]);
    await engine.request("lorebooks.delete", { id: lorebook });
    expect(await marked(s)).toEqual(
      sorted(`link:${lorebook}//${character}`, `lorebook:${lorebook}`),
    );

    const { id: text } = await engine.request("savedTexts.save", { name: "Rain", text: "Rain." });
    expect(await marked(s)).toEqual([`text:${text}`]);
    await engine.request("savedTexts.delete", { id: text });
    expect(await marked(s)).toEqual([`text:${text}`]);

    const theme = (await engine.request("themes.list"))[0];
    const { id: look } = await engine.request("themes.save", {
      theme: { ...theme?.theme, name: "Dusk" },
    });
    expect(await marked(s)).toEqual([`look:${look}`]);
    await engine.request("themes.delete", { id: look });
    expect(await marked(s)).toEqual([`look:${look}`]);
  });

  it("marks folders and connections without marking the stories that used them", async () => {
    const s = await synced();
    const { engine, connectionId } = s;
    const { id: folder } = await engine.request("folders.save", { name: "Tales" });
    const { id: character } = await engine.request("characters.save", person("Ada"));
    const { id: chatId } = await engine.request("chats.create", {
      characterIds: [character],
      folderId: folder,
    });
    await engine.request("chats.update", {
      id: chatId,
      model: { connectionId, modelId: "test-model" },
    });
    await marked(s);
    await engine.request("folders.delete", { id: folder, stories: "keep" });
    expect(await marked(s)).toEqual([`folder:${folder}`]);

    await engine.request("models.saveSettings", {
      connectionId,
      modelId: "test-model",
      memoryLimit: 9000,
    });
    expect(await marked(s)).toEqual([`model:${connectionId}/test-model`]);
    await engine.request("connections.test", { id: connectionId });
    expect(await marked(s)).toEqual([]);
    await engine.request("connections.delete", { id: connectionId });
    expect(await marked(s)).toEqual(
      sorted(`connection:${connectionId}`, `model:${connectionId}/test-model`, "setting:mainModel"),
    );
  });

  it("leaves alone what belongs to the device", async () => {
    const s = await synced();
    await s.engine.request("settings.set", {
      textSize: 18,
      mode: "dark",
      chatStyle: "novel",
      showMatureContent: true,
    });
    await s.engine.request("files.add", { file: new Blob([PNG], { type: "image/png" }) });
    expect(await marked(s)).toEqual([]);
  });

  it("marks an imported character and its lorebook", async () => {
    const s = await synced();
    const { id } = await s.engine.request("characters.save", person("Mara"));
    const file = await s.engine.request("library.export", {
      kind: "characters",
      id,
      format: "json",
    });
    await marked(s);
    const imported = await s.engine.request("library.import", { file, choice: "keepBoth" });
    expect(await marked(s)).toEqual([`character:${imported.id}`]);
  });
});

describe("moving to version 5", () => {
  it("keeps the order of swipes, also for greetings made in the same moment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-v4-"));
    const platform = createNodePlatform(dir);
    const old = {
      version: 4,
      build: () => [...SCHEMA_V4.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 4" }],
      migrations: MIGRATIONS,
    };
    await openStore(platform.db, { schema: old });
    await platform.db.batch("main", [
      {
        sql: "INSERT INTO chats (id, title, lastActivityAt, createdAt, updatedAt) VALUES ('c', 'T', 1, 1, 1)",
      },
      // The ids sort backwards, so only the order they were written in can give the right one.
      ...["m3", "m2", "m1"].map((id) => ({
        sql: `INSERT INTO messages (id, chatId, role, status, partsJson, createdAt, updatedAt)
              VALUES (?, 'c', 'assistant', 'complete', '[]', 100, 100)`,
        params: [id],
      })),
    ]);
    await platform.close();
    const next = createNodePlatform(dir);
    const opened = await openStore(next.db);
    expect(opened).toMatchObject({ status: "ready", migratedFrom: 4 });
    const tree = await StoryTree.load(new Store(next.db), "c");
    expect(tree.children.get(null)?.map((row) => row.id)).toEqual(["m3", "m2", "m1"]);
    expect(SCHEMA_VERSION).toBe(10);
    await next.close();
  });
});

describe("backups", () => {
  it("restores a backup made with sync on, and sync is off afterwards", async () => {
    const s = await connected();
    await syncOn(s);
    const { engine, ai } = s;
    const chatId = await tale(engine, "Ada");
    ai.next(["Hello."]);
    const done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "Hi." });
    await done;
    await marked(s);

    const file = await engine.request("backup.create");
    // Making the backup emptied device tables in its copy; none of that is a change here.
    expect(await marked(s)).toEqual([]);
    const seen = await engine.request("backup.inspect", { file: file.content });
    await engine.request("backup.restore", { id: seen.id });
    expect(await isInstalled(syncDatabase(s.platform.db))).toBe(false);
    expect((await engine.request("chats.list", {})).chats).toHaveLength(1);
    await engine.request("characters.save", person("Bea"));
  });
});

describe("the engine", () => {
  it("still notes changes after it is started again", async () => {
    const s = await synced();
    await s.engine.request("app.takeOver");
    const { id } = await (s.engine as Engine).request("characters.save", person("Bea"));
    expect(await marked(s)).toEqual([`character:${id}`]);
  });
});
