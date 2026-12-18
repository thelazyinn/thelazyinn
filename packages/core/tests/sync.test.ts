import { readFileSync } from "node:fs";
import { newCode } from "knapsync";
import { type PretendStorage, pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import type { Engine } from "../src/index.js";
import { connected, PNG, person, say, setup, tale } from "./engine-setup.js";

const SENTENCE = "The lighthouse keeper never came down again";

/** What one engine shows of its stories, cards and pictures. */
async function library(engine: Engine) {
  const { chats } = await engine.request("chats.list", {});
  const stories = [];
  for (const chat of [...chats].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const open = await engine.request("chats.open", { id: chat.id });
    stories.push({
      title: open.title,
      cast: open.cast.map((one) => [one.name, one.avatarHash]),
      messages: open.messages.map((m) => [m.id, m.role, m.parts, m.versionIds]),
    });
  }
  const characters = await engine.request("characters.list");
  return {
    stories,
    characters: characters
      .map((c) => [c.id, c.name, c.avatarHash])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}

async function two(storage: PretendStorage = pretendStorage()) {
  const phone = await connected(undefined, { syncStorage: storage });
  await phone.engine.request("sync.setUp", { name: "phone" });
  const code = await phone.engine.request("sync.code");
  const laptop = await setup(undefined, phone.ai, { syncStorage: storage });
  await laptop.engine.request("sync.join", { code, name: "laptop" });
  await phone.engine.request("sync.now");
  const [asked] = await phone.engine.request("sync.devices");
  await phone.engine.request("sync.allow", { deviceId: asked?.id ?? "" });
  await catchUp(laptop.engine, phone.engine);
  return { storage, code, phone, laptop };
}

/** The first sends what it has and the second takes it, then the other way. */
async function catchUp(from: Engine, to: Engine) {
  for (let i = 0; i < 2; i++) {
    await from.request("sync.now");
    await to.request("sync.now");
  }
}

describe("two engines", () => {
  it("end up with the same stories, cards and pictures", async () => {
    const { storage, phone, laptop } = await two();
    const chatId = await tale(phone.engine, "Ada", "Brin");
    await phone.engine.request("characters.save", {
      ...person("Cora"),
      avatar: new Blob([PNG], { type: "image/png" }),
    });
    phone.ai.next([SENTENCE]);
    await say(phone.engine, chatId, "What happened to the keeper?");
    await catchUp(phone.engine, laptop.engine);

    expect(await library(laptop.engine)).toEqual(await library(phone.engine));
    const cora = (await laptop.engine.request("characters.list")).find((c) => c.name === "Cora");
    const hash = cora?.avatarHash ?? "";
    expect((await laptop.engine.request("files.get", { hash })).size).toBe(PNG.length);

    laptop.ai.next(["He kept the light."]);
    await say(laptop.engine, chatId, "And then?");
    const mine = await tale(laptop.engine, "Dov");
    await catchUp(laptop.engine, phone.engine);

    expect(await library(phone.engine)).toEqual(await library(laptop.engine));
    expect((await phone.engine.request("chats.open", { id: mine })).cast).toHaveLength(2);
    for (const bytes of storage.received) {
      const text = Buffer.from(bytes).toString("latin1");
      for (const readable of [SENTENCE, "Ada", "secret-key", "Welcome"]) {
        expect(text.includes(readable), readable).toBe(false);
      }
    }
  });

  it("carry renames, deletions and settings across", async () => {
    const { phone, laptop } = await two();
    const chatId = await tale(phone.engine, "Ada");
    const extra = await tale(phone.engine, "Brin");
    await catchUp(phone.engine, laptop.engine);
    const [ada] = (await laptop.engine.request("characters.list")).filter((c) => c.name === "Ada");
    await laptop.engine.request("characters.save", { ...person("Adele"), id: ada?.id });
    await laptop.engine.request("chats.delete", { ids: [extra] });
    await laptop.engine.request("settings.set", { autoTitles: true });
    await catchUp(laptop.engine, phone.engine);

    expect((await phone.engine.request("chats.list", {})).chats.map((c) => c.id)).toEqual([chatId]);
    const open = await phone.engine.request("chats.open", { id: chatId });
    expect(open.cast.map((one) => one.name)).toContain("Adele");
    expect((await phone.engine.request("settings.get")).autoTitles).toBe(true);
    expect(await library(phone.engine)).toEqual(await library(laptop.engine));
  });

  it("stay in step on a storage that misbehaves", async () => {
    let state = 7;
    const storage = pretendStorage({
      random: () => {
        state = (Math.imul(state, 48271) + 1) >>> 0;
        return state / 2 ** 32;
      },
    });
    const { phone, laptop } = await two(storage);
    storage.faults = { old: 0.15, cut: 0.1, missing: 0.1, refused: 0.05 };
    await tale(phone.engine, "Ada");
    await tale(laptop.engine, "Brin");
    for (let i = 0; i < 40; i++) await catchUp(phone.engine, laptop.engine);
    storage.faults = {};
    await catchUp(phone.engine, laptop.engine);

    const found = await library(phone.engine);
    expect(found.stories).toHaveLength(2);
    expect(await library(laptop.engine)).toEqual(found);
  });

  it("turn sync off after leaving, and keep the key out of the database", async () => {
    const { phone, code } = await two();
    expect(await phone.engine.request("sync.status")).toMatchObject({ state: "ready" });
    const rows = await phone.platform.db.query("main", "SELECT * FROM knapsync_state");
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(readFileSync(`${phone.dir}/vault/vault.json`, "utf8")).not.toContain(code);

    await phone.engine.request("sync.leave");
    expect(await phone.engine.request("sync.status")).toMatchObject({ state: "off" });
    expect(await phone.platform.sync.status()).toBe("none");
  });

  it("keep the code and the sync state when the saved keys are locked", async () => {
    const storage = pretendStorage();
    const first = await connected(undefined, { syncStorage: storage });
    await first.engine.request("sync.setUp", { name: "phone" });
    await first.platform.vault.setPassphrase("open sesame");
    await first.platform.close();
    const again = await setup(first.dir, first.ai, { syncStorage: storage });

    expect(await again.engine.request("sync.status")).toMatchObject({ state: "waiting" });
    await expect(again.engine.request("sync.leave")).rejects.toMatchObject({
      code: "VAULT_LOCKED",
    });
    await again.platform.vault.unlock("open sesame");
    expect(await again.engine.request("sync.now")).toMatchObject({ state: "ready" });
  });

  it("ask for the code again after the saved keys are reset", async () => {
    const { phone, code } = await two();
    await phone.platform.vault.reset();
    expect(await phone.engine.request("sync.status")).toMatchObject({
      state: "paused",
      reason: "code",
    });
    await phone.engine.request("sync.join", { code, name: "phone" });
    expect(await phone.engine.request("sync.status")).toMatchObject({ state: "ready" });
  });

  it("refuse a mistyped code and change nothing", async () => {
    const { engine, platform } = await setup(undefined, undefined, {
      syncStorage: pretendStorage(),
    });
    const typo = `${(await newCode()).slice(0, -1)}`;
    await expect(engine.request("sync.join", { code: typo, name: "x" })).rejects.toMatchObject({
      code: "INVALID",
    });
    expect(await platform.sync.status()).toBe("none");
  });
});
