import { pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import type { Conflict, Engine } from "../src/index.js";
import {
  connected,
  ended,
  PASSPHRASE,
  PNG,
  person,
  say,
  setup,
  tale,
  words,
} from "./engine-setup.js";
import { catchUp, library, two } from "./sync-setup.js";

const open = (engine: Engine, chatId: string) => engine.request("chats.open", { id: chatId });
const texts = async (engine: Engine, chatId: string) =>
  (await open(engine, chatId)).messages.map((m) => words(m));

async function reply(engine: Engine, choice: "mine" | "theirs" | "both" | "accept") {
  const [found] = await engine.request("sync.conflicts");
  expect(found, "a question").toBeDefined();
  const { item, revision } = found as Conflict;
  await engine.request("sync.answer", { item, choice, revision });
}

/** A story both devices hold, with one reply. */
async function shared() {
  const found = await two();
  const { phone, laptop } = found;
  const chatId = await tale(phone.engine, "Ada");
  // Keys stay on each device, so the laptop gets its own.
  await catchUp(phone.engine, laptop.engine);
  await laptop.engine.request("connections.save", {
    id: phone.connectionId,
    name: "Test service",
    protocol: "openai-completions",
    baseUrl: phone.ai.url,
    usesKey: true,
    key: "secret-key",
  });
  await catchUp(laptop.engine, phone.engine);
  phone.ai.next(["The first reply."]);
  await say(phone.engine, chatId, "Hello.");
  await catchUp(phone.engine, laptop.engine);
  return { ...found, chatId, a: phone.engine, b: laptop.engine };
}

/** Both sides keep theirs until the question is answered, then the other follows by itself. */
async function keepBoth(a: Engine, b: Engine) {
  await catchUp(a, b);
  expect(await a.request("sync.conflicts")).toMatchObject([{ kind: "story", canKeepBoth: true }]);
  expect(await b.request("sync.conflicts")).toHaveLength(1);
  await reply(a, "both");
  await catchUp(a, b);
  await catchUp(b, a);
  expect(await a.request("sync.conflicts")).toEqual([]);
  expect(await b.request("sync.conflicts")).toEqual([]);
  expect(await library(b)).toEqual(await library(a));
}

const versions = async (engine: Engine, chatId: string, id: string) =>
  (await open(engine, chatId)).messages.find((m) => m.versionIds.includes(id))?.versionIds ?? [];

describe("a story changed on two devices", () => {
  it("asks with the story's name and what each side added", async () => {
    const { phone, laptop, chatId, a, b } = await shared();
    phone.ai.next(["The phone's answer."]);
    await say(a, chatId, "From the phone.");
    laptop.ai.next(["The laptop's answer."]);
    await say(b, chatId, "From the laptop.");
    await catchUp(a, b);
    const [asked] = await a.request("sync.conflicts");
    const { title } = await open(a, chatId);
    expect(asked).toMatchObject({
      kind: "story",
      title,
      devices: ["laptop"],
      mine: { messages: 2, text: "The phone's answer.", isDeleted: false },
      theirs: { messages: 2, text: "The laptop's answer.", isDeleted: false },
    });
    expect(asked?.mine.at).toBeGreaterThan(0);
    expect(asked?.theirs.at).toBeGreaterThan(0);
  });

  it("keeps both runs of new messages as versions of each other", async () => {
    const { phone, laptop, chatId, a, b } = await shared();
    phone.ai.next(["The phone's answer."]);
    await say(a, chatId, "From the phone.");
    laptop.ai.next(["The laptop's answer."]);
    await say(b, chatId, "From the laptop.");
    const mine = (await texts(a, chatId)).join(" ");
    expect(mine).toContain("From the phone.");

    await keepBoth(a, b);
    // Each run is still there, one of them shown and the other a swipe away.
    const messages = (await open(a, chatId)).messages;
    const forked = messages.find((m) => m.versionIds.length > 1 && m.role === "user");
    expect(forked?.versionIds).toHaveLength(2);
    const seen: string[] = [];
    for (const id of forked?.versionIds ?? []) {
      await a.request("messages.select", { chatId, messageId: id });
      seen.push((await texts(a, chatId)).join(" "));
    }
    expect(seen.join(" ")).toContain("The phone's answer.");
    expect(seen.join(" ")).toContain("The laptop's answer.");
  });

  it("keeps both edits of one message", async () => {
    const { chatId, a, b } = await shared();
    const last = (await open(a, chatId)).messages.at(-1);
    const edit = (engine: Engine, text: string) =>
      engine.request("messages.edit", { chatId, messageId: last?.id ?? "", text });
    await edit(a, "Edited on the phone.");
    await edit(b, "Edited on the laptop.");
    await keepBoth(a, b);

    const ids = await versions(a, chatId, last?.id ?? "");
    expect(ids).toHaveLength(2);
    const seen: (string | undefined)[] = [];
    for (const id of ids) {
      await a.request("messages.select", { chatId, messageId: id });
      seen.push((await texts(a, chatId)).at(-1));
    }
    expect(seen.sort()).toEqual(["Edited on the laptop.", "Edited on the phone."]);
  });

  it("asks when a message was deleted on one and edited on the other, and keeps the edit", async () => {
    const { chatId, a, b, phone } = await shared();
    const last = (await open(a, chatId)).messages.at(-1);
    await a.request("messages.delete", { chatId, messageId: last?.id ?? "" });
    await b.request("messages.edit", { chatId, messageId: last?.id ?? "", text: "Still here." });
    await keepBoth(a, b);
    const all = await phone.platform.db.query("main", "SELECT partsJson, isDeleted FROM messages");
    expect(JSON.stringify(all)).toContain("Still here.");
  });

  it("keeps ours of what a tracker wrote on both", async () => {
    const { chatId, a, b, phone, laptop } = await shared();
    const last = (await open(a, chatId)).messages.at(-1);
    const track = (side: Pick<typeof phone, "platform">, mood: string) =>
      side.platform.db.batch("main", [
        {
          sql: `INSERT INTO node_state (id, chatId, messageId, addonId, stateJson, dataVersion, updatedAt)
                VALUES (?, ?, ?, 'mood', ?, 1, 1)`,
          params: [`state-${mood}`, chatId, last?.id ?? "", JSON.stringify({ mood })],
        },
      ]);
    await track(phone, "calm");
    await track(laptop, "tense");
    await keepBoth(a, b);
    for (const side of [phone, laptop]) {
      const rows = await side.platform.db.query("main", "SELECT stateJson FROM node_state");
      expect(rows).toEqual([{ stateJson: JSON.stringify({ mood: "calm" }) }]);
    }
  });

  it("can take the other side, and asks again when the two choose differently", async () => {
    const { chatId, a, b } = await shared();
    await a.request("chats.update", { id: chatId, title: "Phone's title" });
    await b.request("chats.update", { id: chatId, title: "Laptop's title" });
    await catchUp(a, b);
    // Both answer before hearing of the other's answer.
    await a.request("sync.conflicts");
    await reply(a, "mine");
    await reply(b, "mine");
    await catchUp(a, b);
    expect((await open(a, chatId)).title).toBe("Phone's title");
    expect((await open(b, chatId)).title).toBe("Laptop's title");
    await reply(a, "theirs");
    await catchUp(a, b);
    // The laptop already shows what the phone now chose, so it isn't asked.
    expect(await b.request("sync.conflicts")).toEqual([]);
    expect((await open(a, chatId)).title).toBe("Laptop's title");
    expect(await library(b)).toEqual(await library(a));
  });

  it("is deleted without a question when one side deleted it", async () => {
    const { chatId, a, b, laptop } = await shared();
    await a.request("chats.delete", { ids: [chatId] });
    laptop.ai.next(["Never to be read."]);
    await say(b, chatId, "Writing offline.");
    await catchUp(a, b);
    for (const engine of [a, b]) {
      expect((await engine.request("chats.list", {})).chats).toEqual([]);
      expect(await engine.request("sync.conflicts")).toEqual([]);
    }
  });

  it("keeps its saved names when a character it uses is deleted elsewhere", async () => {
    const { chatId, a, b } = await shared();
    const [ada] = await b.request("characters.list");
    await b.request("characters.delete", { id: ada?.id ?? "" });
    await catchUp(b, a);
    expect(await a.request("characters.list")).toEqual([]);
    expect((await open(a, chatId)).cast.map((one) => one.name)).toContain("Ada");
  });
});

describe("edge cases", () => {
  it("lets a reply finish before applying a change to its story", async () => {
    const { chatId, a, b, phone } = await shared();
    await b.request("chats.update", { id: chatId, title: "Renamed elsewhere" });
    await b.request("sync.now");
    phone.ai.next({ text: ["Still ", "going."], hold: true });
    const asked = phone.ai.nextRequest();
    const done = ended(a, chatId);
    await a.request("turn.send", { chatId, text: "Go on." });
    await asked;
    await a.request("sync.now");
    expect((await open(a, chatId)).title).not.toBe("Renamed elsewhere");
    phone.ai.letGo();
    await done;
    await catchUp(a, b);
    // The reply and the rename are two changes to one story, so this one is asked about.
    expect(await a.request("sync.conflicts")).toHaveLength(1);
    expect((await texts(a, chatId)).at(-1)).toBe("Still going.");
  });

  it("keeps the stories of both when a device that has some joins", async () => {
    const storage = pretendStorage();
    const phone = await connected(undefined, { syncStorage: storage });
    const laptop = await setup(undefined, phone.ai, { syncStorage: storage });
    await tale(phone.engine, "Ada");
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const own = await tale(laptop.engine, "Brin");
    await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    await catchUp(laptop.engine, phone.engine);
    const [asked] = await phone.engine.request("sync.devices");
    await phone.engine.request("sync.allow", { deviceId: asked?.id ?? "" });
    await catchUp(laptop.engine, phone.engine);

    const found = await library(phone.engine);
    expect(found.stories).toHaveLength(2);
    expect(await library(laptop.engine)).toEqual(found);
    expect((await open(phone.engine, own)).cast).toHaveLength(2);
  });

  it("turns sync off on a device whose backup is restored, and asks when it joins again", async () => {
    const { chatId, a, b } = await shared();
    const backup = await a.request("backup.create");
    await a.request("chats.update", { id: chatId, title: "Since the backup" });
    await catchUp(a, b);
    const opened = await a.request("backup.inspect", { file: backup.content });
    await a.request("backup.restore", { id: opened.id });
    expect(await a.request("sync.status")).toMatchObject({ state: "off" });

    await a.request("sync.join", { name: "phone again", passphrase: PASSPHRASE });
    await catchUp(a, b);
    const [asked] = (await b.request("sync.devices")).filter((d) => !d.isAllowed);
    await b.request("sync.allow", { deviceId: asked?.id ?? "" });
    await catchUp(b, a);
    expect((await a.request("sync.conflicts")).length).toBeGreaterThan(0);
    expect((await open(a, chatId)).title).not.toBe("Since the backup");
  });
});

describe("links between things that arrive together", () => {
  it("keeps a picture's story when the character and the story are both new", async () => {
    const { phone, laptop } = await two();
    const chatId = await tale(phone.engine, "Ada");
    const [ada] = await phone.engine.request("characters.list");
    const { hash } = await phone.engine.request("files.add", {
      file: new Blob([PNG], { type: "image/png" }),
    });
    await phone.platform.db.batch("main", [
      {
        sql: `INSERT INTO pictures (id, hash, chatId, characterId, kind, madeBy, requestJson, writerId, painterId, createdAt)
              VALUES ('p', ?, ?, ?, 'portrait', 'user', '{}', 'w', 'i', 1)`,
        params: [hash, chatId, ada?.id ?? ""],
      },
    ]);
    await catchUp(phone.engine, laptop.engine);
    const found = await laptop.platform.db.query("main", "SELECT chatId FROM pictures");
    expect(found).toEqual([{ chatId }]);
  });
});

describe("removing a device", () => {
  it("finishes a removal that was interrupted the next time it syncs", async () => {
    const { phone, laptop, storage } = await two();
    const lost = await setup(undefined, phone.ai, { syncStorage: storage });
    await lost.engine.request("sync.join", { name: "lost", passphrase: PASSPHRASE });
    await catchUp(lost.engine, phone.engine);
    const found = (await phone.engine.request("sync.devices")).find((d) => d.name === "lost");
    await phone.engine.request("sync.allow", { deviceId: found?.id ?? "" });
    await catchUp(phone.engine, laptop.engine);

    const { delete: remove } = storage;
    storage.delete = async () => {
      throw new Error("The app was closed");
    };
    await expect(
      phone.engine.request("sync.removeDevice", {
        deviceId: found?.id ?? "",
        passphrase: PASSPHRASE,
      }),
    ).rejects.toBeDefined();
    storage.delete = remove;
    expect(await phone.engine.request("sync.now")).toMatchObject({ state: "ready" });
    const left = await phone.platform.db.query(
      "main",
      "SELECT key FROM device_settings WHERE key = 'syncRotation'",
    );
    expect(left).toEqual([]);
    expect(await phone.platform.sync.hasRotation()).toBe(false);
  });

  it("finishes a removal that was interrupted when the app starts again", async () => {
    const { phone, laptop, storage } = await two();
    const lost = await setup(undefined, phone.ai, { syncStorage: storage });
    await lost.engine.request("sync.join", { name: "lost", passphrase: PASSPHRASE });
    await catchUp(lost.engine, phone.engine);
    const found = (await phone.engine.request("sync.devices")).find((d) => d.name === "lost");
    await phone.engine.request("sync.allow", { deviceId: found?.id ?? "" });
    await catchUp(phone.engine, laptop.engine);

    const { delete: remove } = storage;
    storage.delete = async () => {
      throw new Error("The app was closed");
    };
    await expect(
      phone.engine.request("sync.removeDevice", {
        deviceId: found?.id ?? "",
        passphrase: PASSPHRASE,
      }),
    ).rejects.toBeDefined();
    const journal = () =>
      phone.platform.db.query("main", "SELECT key FROM device_settings WHERE key = 'syncRotation'");
    expect(await journal()).toHaveLength(1);
    expect(await phone.platform.sync.hasRotation()).toBe(true);

    storage.delete = remove;
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai, { syncStorage: storage });
    const deadline = Date.now() + 10_000;
    while (
      (
        await again.platform.db.query(
          "main",
          "SELECT key FROM device_settings WHERE key = 'syncRotation'",
        )
      ).length > 0
    ) {
      if (Date.now() > deadline) throw new Error("The removal was not finished");
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await again.platform.sync.hasRotation()).toBe(false);

    expect(await laptop.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "moved",
    });
    await laptop.engine.request("sync.rejoin", { passphrase: PASSPHRASE });
    expect(await lost.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "removed",
    });
  });

  it("moves the rest to a new code and leaves the removed one behind", async () => {
    const { phone, laptop, storage } = await two();
    const lost = await setup(undefined, phone.ai, { syncStorage: storage });
    await lost.engine.request("sync.join", { name: "lost", passphrase: PASSPHRASE });
    await catchUp(lost.engine, phone.engine);
    const found = (await phone.engine.request("sync.devices")).find((d) => d.name === "lost");
    await phone.engine.request("sync.allow", { deviceId: found?.id ?? "" });
    await catchUp(phone.engine, laptop.engine);

    await expect(
      phone.engine.request("sync.removeDevice", {
        deviceId: found?.id ?? "",
        passphrase: "not the passphrase",
      }),
    ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await phone.engine.request("sync.removeDevice", {
      deviceId: found?.id ?? "",
      passphrase: PASSPHRASE,
    });
    expect(await laptop.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "moved",
    });
    await expect(
      laptop.engine.request("sync.changePassphrase", {
        current: PASSPHRASE,
        next: "a brand new passphrase",
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
    // A device that hasn't caught up can't start a second move.
    await expect(
      laptop.engine.request("sync.removeDevice", { deviceId: "any", passphrase: PASSPHRASE }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await laptop.engine.request("sync.rejoin", { passphrase: PASSPHRASE });
    const chatId = await tale(phone.engine, "Ada");
    await catchUp(phone.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(phone.engine));

    expect(await lost.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "removed",
    });
    await expect(
      lost.engine.request("sync.rejoin", { passphrase: PASSPHRASE }),
    ).rejects.toMatchObject({ code: "INVALID" });
    expect((await lost.engine.request("chats.list", {})).chats.map((c) => c.id)).not.toContain(
      chatId,
    );

    await lost.engine.request("sync.leave", { deleteCopy: true });
    expect(await phone.engine.request("sync.probe")).toMatchObject({ found: true });
    await phone.engine.request("sync.now");
    expect(await phone.engine.request("sync.checkPassphrase", { passphrase: PASSPHRASE })).toBe(
      true,
    );
  });
});

/** Random work on real engines, with questions answered as they come. */
describe("engines at random", () => {
  it.each([
    { count: 2, seed: 3 },
    { count: 3, seed: 11 },
  ])(
    "$count devices end up the same (seed $seed)",
    { timeout: 60_000 },
    async ({ count, seed }) => {
      let state = seed;
      const random = () => {
        state = (Math.imul(state, 48271) + 1) >>> 0;
        return state / 2 ** 32;
      };
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;

      const { phone, laptop, storage } = await two();
      const sides: Pick<typeof laptop, "engine" | "platform">[] = [phone, laptop];
      if (count === 3) {
        const third = await setup(undefined, phone.ai, { syncStorage: storage });
        await third.engine.request("sync.join", { name: "tablet", passphrase: PASSPHRASE });
        await catchUp(third.engine, phone.engine);
        for (const found of await phone.engine.request("sync.devices")) {
          if (!found.isAllowed) await phone.engine.request("sync.allow", { deviceId: found.id });
        }
        await catchUp(phone.engine, laptop.engine);
        sides.push(third);
      }
      const engines = sides.map((side) => side.engine);

      let made = 0;
      const act = async (engine: Engine) => {
        const { chats } = await engine.request("chats.list", {});
        const characters = await engine.request("characters.list");
        const value = `${pick(["rain", "snow", "fog"])} ${++made}`;
        const choice = random();
        if (chats.length === 0 || choice < 0.12) await tale(engine, `Cast ${made}`);
        else if (choice < 0.55) {
          const chatId = pick(chats).id;
          const { messages } = await open(engine, chatId);
          const message = messages.length > 0 ? pick(messages) : undefined;
          if (message && choice < 0.35) {
            await engine.request("messages.edit", { chatId, messageId: message.id, text: value });
          } else if (message && choice < 0.45) {
            await engine.request("messages.delete", { chatId, messageId: message.id });
          } else await engine.request("chats.update", { id: chatId, title: value });
        } else if (choice < 0.62) await engine.request("chats.delete", { ids: [pick(chats).id] });
        else if (choice < 0.8 && characters.length > 0) {
          await engine.request("characters.save", { ...person(value), id: pick(characters).id });
        } else if (choice < 0.9) {
          await engine.request("personas.save", { name: value, description: value, looks: "" });
        } else await engine.request("settings.set", { autoTitles: random() < 0.5 });
      };

      const answerOne = async (engine: Engine) => {
        const found = await engine.request("sync.conflicts");
        if (found.length === 0) return false;
        const { item, revision, canKeepBoth, canAccept } = pick(found);
        const choices: ("mine" | "theirs" | "both" | "accept")[] = ["mine", "theirs"];
        if (canKeepBoth) choices.push("both");
        if (canAccept) choices.push("accept");
        const status = await engine.request("sync.answer", {
          item,
          revision,
          choice: pick(choices),
        });
        expect(status.reason, status.message).toBeUndefined();
        return true;
      };

      const sync = async (engine: Engine) => {
        const status = await engine.request("sync.now");
        expect(status.reason, status.message).toBeUndefined();
      };

      for (let step = 0; step < 60; step++) {
        const engine = pick(engines);
        const what = random();
        if (what < 0.55) await act(engine);
        else if (what < 0.85) await sync(engine);
        else await answerOne(engine);
      }

      let isQuiet = false;
      for (let i = 0; i < 20 && !isQuiet; i++) {
        for (const engine of engines) await sync(engine);
        isQuiet = true;
        for (const engine of engines) if (await answerOne(engine)) isQuiet = false;
      }
      expect(isQuiet).toBe(true);
      for (let i = 0; i < 2; i++) for (const engine of engines) await sync(engine);

      const [first, ...others] = await Promise.all(engines.map(library));
      for (const other of others) expect(other).toEqual(first);
      for (const side of sides) {
        expect(await side.platform.db.query("main", "PRAGMA foreign_key_check")).toEqual([]);
      }
    },
  );
});
