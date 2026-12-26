import { readFileSync } from "node:fs";
import type { SyncStorage } from "knapsync";
import { pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import { packDevice, unpackDevice } from "../src/sync/device.js";
import { connected, PASSPHRASE, PNG, person, say, setup, tale } from "./engine-setup.js";
import { catchUp, library, two } from "./sync-setup.js";

const SENTENCE = "The lighthouse keeper never came down again";

describe("device names", () => {
  it("carry what kind of device it is to the others, and show only the name", async () => {
    const { phone, laptop } = await two();
    const seen = await phone.engine.request("sync.devices");
    expect(seen).toMatchObject([{ name: "laptop", kind: { app: "desktop", os: "mac" } }]);
    expect(await phone.engine.request("sync.name")).toBe("phone");
    expect(await phone.engine.request("sync.kind")).toEqual({ app: "android", os: "android" });
    const back = await laptop.engine.request("sync.devices");
    expect(back).toMatchObject([{ name: "phone", kind: { app: "android", os: "android" } }]);
  });

  it("read a name that has no kind, or one it doesn't know, as a plain name", () => {
    expect(unpackDevice("Kitchen")).toEqual({ name: "Kitchen" });
    expect(unpackDevice("Kitchen\u001fmoon:phone")).toEqual({ name: "Kitchen" });
    expect(unpackDevice(packDevice("A\u001fB", { app: "web", os: "linux" }))).toEqual({
      name: "A B",
      kind: { app: "web", os: "linux" },
    });
    const iphone = { app: "ios", os: "ios" } as const;
    expect(unpackDevice(packDevice("Phone", iphone))).toEqual({ name: "Phone", kind: iphone });
  });
});

describe("two engines", () => {
  it("don't pay the main model twice to check the same card", async () => {
    const { phone, laptop } = await two();
    const [connection] = await laptop.engine.request("connections.list");
    if (!connection) throw new Error("No connection");
    await laptop.engine.request("connections.save", { ...connection, key: "secret-key" });
    await phone.engine.request("settings.set", { checkCards: true });
    const checked = () =>
      phone.ai.requests
        .map(({ body }) => JSON.stringify(body.messages))
        .filter((text) => text.includes("How old are the people"));
    await phone.engine.request("characters.save", person("Cora"));
    await expect.poll(() => checked().length).toBe(1);
    await catchUp(phone.engine, laptop.engine);
    await expect
      .poll(async () => (await laptop.engine.request("characters.list")).map((c) => c.name))
      .toEqual(["Cora"]);

    // Cards are read in turn, so once this one was read, Cora's turn is over.
    await laptop.engine.request("characters.save", person("Dov"));
    await expect.poll(() => checked().some((text) => text.includes("Dov"))).toBe(true);
    expect(checked().filter((text) => text.includes("Cora"))).toHaveLength(1);
  });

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
      // Long enough that random bytes don't contain them by chance.
      for (const readable of [SENTENCE, "Ada is a regular.", "secret-key", "Welcome"]) {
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
    await first.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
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

  it("open Google's sign-in before anything else, or a browser blocks the window", async () => {
    const { phone, storage } = await two();
    await phone.platform.db.batch("main", [
      { sql: "DELETE FROM device_settings WHERE key = 'syncJoin'", params: [] },
    ]);
    let reads = 0;
    const { read } = storage;
    storage.read = async (path, tag) => {
      reads += 1;
      return read(path, tag);
    };
    let used: number | undefined;
    phone.platform.driveAuth = async () => {
      used = reads;
      throw new Error("closed");
    };
    await expect(phone.engine.request("sync.connect", { kind: "drive" })).rejects.toThrow();
    expect(used).toBe(0);
  });

  it("tell the daily report only numbers and the kind of storage", async () => {
    const { phone, laptop } = await two();
    expect(await phone.engine.request("sync.facts")).toBeNull();
    await laptop.platform.db.batch("main", [
      {
        sql: "INSERT OR REPLACE INTO device_settings (key, valueJson, updatedAt) VALUES ('syncStorage', ?, 1)",
        params: [JSON.stringify({ kind: "webdav", url: "https://dav.example", name: "ada" })],
      },
    ]);
    const facts = await laptop.engine.request("sync.facts");
    expect(facts).toEqual({ storage: "webdav", devices: 2, changesToday: expect.any(Number) });
    expect(facts?.changesToday).toBeGreaterThan(0);
  });

  it("ask for the code again after the saved keys are reset", async () => {
    const { phone } = await two();
    await phone.platform.vault.reset();
    expect(await phone.engine.request("sync.status")).toMatchObject({
      state: "paused",
      reason: "code",
    });
    await phone.engine.request("sync.join", { name: "phone", passphrase: PASSPHRASE });
    expect(await phone.engine.request("sync.status")).toMatchObject({ state: "ready" });
  });

  it("refuse a wrong passphrase, and a storage with no sync, and change nothing", async () => {
    const storage = pretendStorage();
    const { engine, platform } = await setup(undefined, undefined, { syncStorage: storage });
    await expect(
      engine.request("sync.join", { name: "x", passphrase: PASSPHRASE }),
    ).rejects.toMatchObject({ code: "INVALID" });

    const first = await connected(undefined, { syncStorage: storage });
    await first.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    await expect(
      engine.request("sync.join", { name: "x", passphrase: "not the passphrase" }),
    ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    expect(await platform.sync.status()).toBe("none");
    expect(await engine.request("sync.probe")).toMatchObject({ found: true });
  });

  it("keep the sync in storage under a passphrase that can be changed from any device", async () => {
    const { phone, laptop } = await two();
    await expect(
      phone.engine.request("sync.changePassphrase", {
        current: "nope nope nope",
        next: "another good passphrase",
      }),
    ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await expect(
      phone.engine.request("sync.changePassphrase", { current: PASSPHRASE, next: "2 short" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await laptop.engine.request("sync.changePassphrase", {
      current: PASSPHRASE,
      next: "a brand new passphrase",
    });
    // The code stays, so nothing is asked of the other device.
    expect(await phone.engine.request("sync.now")).toMatchObject({ state: "ready" });
    expect(await phone.engine.request("sync.checkPassphrase", { passphrase: PASSPHRASE })).toBe(
      false,
    );
    expect(
      await phone.engine.request("sync.checkPassphrase", { passphrase: "a brand new passphrase" }),
    ).toBe(true);
  });

  it("refuse to start a second sync where one already is", async () => {
    const { storage } = await two();
    const other = await connected(undefined, { syncStorage: storage });
    await expect(
      other.engine.request("sync.setUp", { name: "other", passphrase: PASSPHRASE }),
    ).rejects.toMatchObject({ code: "INVALID" });
    expect(await other.platform.sync.status()).toBe("none");
  });

  it("move every other device to a new code when the passphrase is lost", async () => {
    const { phone, laptop } = await two();
    const chatId = await tale(phone.engine, "Ada");
    await catchUp(phone.engine, laptop.engine);
    await laptop.engine.request("sync.resetPassphrase", { next: "a brand new passphrase" });
    expect(await phone.engine.request("sync.checkPassphrase", { passphrase: PASSPHRASE })).toBe(
      false,
    );
    expect(await phone.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "moved",
    });
    await expect(
      phone.engine.request("sync.resetPassphrase", { next: "yet another passphrase" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await phone.engine.request("sync.rejoin", { passphrase: "a brand new passphrase" });
    await say(phone.engine, chatId, "After the reset");
    await catchUp(phone.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(phone.engine));
  });

  it("clear a file its own cut-short setup left, but not another device's", async () => {
    const storage = pretendStorage();
    const phone = await connected(undefined, { syncStorage: storage });
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const file = storage.files.get("join") as Uint8Array;
    await phone.engine.request("sync.leave");
    await expect(
      phone.engine.request("sync.setUp", { name: "phone", passphrase: "another passphrase" }),
    ).rejects.toMatchObject({ code: "INVALID" });

    // Version 0.3 noted the whole file.
    await phone.platform.db.batch("main", [
      {
        sql: "INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('syncSetupFile', ?, 1)",
        params: [JSON.stringify(Buffer.from(file).toString("base64"))],
      },
    ]);
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: "another passphrase" });
    expect(await phone.engine.request("sync.checkPassphrase", { passphrase: PASSPHRASE })).toBe(
      false,
    );
    expect(
      await phone.engine.request("sync.checkPassphrase", { passphrase: "another passphrase" }),
    ).toBe(true);
    const notes = await phone.platform.db.query(
      "main",
      "SELECT key FROM device_settings WHERE key = 'syncSetupFile'",
    );
    expect(notes).toEqual([]);
  });

  it("doesn't make a safety copy or change anything for a wrong passphrase", async () => {
    const { storage } = await two();
    const other = await connected(undefined, { syncStorage: storage });
    await tale(other.engine, "Eve");
    await expect(
      other.engine.request("sync.join", { name: "other", passphrase: "not the passphrase" }),
    ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    expect(await other.engine.request("safetyCopies.list")).toEqual([]);
    expect(await other.engine.request("sync.status")).toMatchObject({ state: "off" });
  });

  it("can start with the first sync running behind", async () => {
    const phone = await connected(undefined, { syncStorage: pretendStorage() });
    const state = await phone.engine.request("sync.setUp", {
      name: "phone",
      passphrase: PASSPHRASE,
      isInBackground: true,
    });
    expect(state.state).not.toBe("off");
    const deadline = Date.now() + 10_000;
    while ((await phone.engine.request("sync.status")).savedAt === null) {
      if (Date.now() > deadline) throw new Error("The first round did not finish");
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await phone.engine.request("sync.status")).toMatchObject({ state: "ready" });
  });
});

/** Two devices whose sync has no password. */
async function open(storage: SyncStorage = pretendStorage()) {
  const phone = await connected(undefined, { syncStorage: storage });
  await phone.engine.request("sync.setUp", { name: "phone" });
  const laptop = await setup(undefined, phone.ai, { syncStorage: storage });
  await laptop.engine.request("sync.join", { name: "laptop" });
  await catchUp(laptop.engine, phone.engine);
  return { storage, phone, laptop };
}

const notes = async (side: { platform: Awaited<ReturnType<typeof setup>>["platform"] }) =>
  JSON.stringify(await side.platform.db.query("main", "SELECT * FROM device_settings"));

describe("a sync without a password", () => {
  it("is joined by whoever gets into the storage, and keeps its code out of the database", async () => {
    const { phone, laptop } = await open();
    await tale(phone.engine, "Ada");
    await catchUp(phone.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(phone.engine));
    expect(await laptop.engine.request("sync.probe")).toMatchObject({
      found: true,
      isLocked: false,
    });
    expect(await laptop.engine.request("sync.hasPassphrase")).toBe(false);
    expect(await notes(phone)).not.toContain(await phone.platform.sync.showCode());
  });

  it("doesn't carry API keys", async () => {
    const { phone } = await open();
    await expect(phone.engine.request("sync.setSecrets", { on: true })).rejects.toMatchObject({
      code: "INVALID",
    });
    expect(await phone.engine.request("sync.secrets")).toBe(false);
  });

  it("gets one later, which the other device types once", async () => {
    const { phone, laptop } = await open();
    const code = await phone.platform.sync.showCode();
    const chatId = await tale(phone.engine, "Ada");
    await phone.engine.request("sync.resetPassphrase", { next: "eight ch" });
    expect(await phone.engine.request("sync.hasPassphrase")).toBe(true);
    expect(await phone.platform.sync.showCode()).not.toBe(code);

    expect(await laptop.engine.request("sync.now")).toMatchObject({ reason: "moved" });
    await expect(laptop.engine.request("sync.rejoin", {})).rejects.toMatchObject({
      code: "WRONG_PASSPHRASE",
    });
    await laptop.engine.request("sync.rejoin", { passphrase: "eight ch" });
    await say(phone.engine, chatId, "Hello");
    await catchUp(phone.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(phone.engine));
  });
});

describe("taking the password off", () => {
  it("never shows a code that was locked", async () => {
    const { phone, laptop, storage, code } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    await phone.engine.request("sync.removePassphrase");
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    expect(new TextDecoder().decode(storage.files.get("join"))).not.toContain(code);
    expect(await notes(phone)).not.toContain(await phone.platform.sync.showCode());

    // The laptop knew a password, so it only follows once its user agrees.
    expect(await laptop.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "moved",
    });
    expect(await laptop.engine.request("sync.rejoin", {})).toMatchObject({ state: "ready" });
  });
});

describe("the file others join with", () => {
  it("is put back when it is gone", async () => {
    const { phone, storage } = await two();
    const file = storage.files.get("join") as Uint8Array;
    storage.files.delete("join");
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai, { syncStorage: storage });
    await again.engine.request("sync.now");
    expect(storage.files.get("join")).toEqual(file);
  });

  it("brings a device that started a second sync over to the first", async () => {
    const base = pretendStorage();
    const phone = await connected(undefined, { syncStorage: base });
    await phone.engine.request("sync.setUp", { name: "phone" });
    await tale(phone.engine, "Ada");
    // Google's search can lag behind a file that was just made.
    let isHidden = true;
    const lagging: SyncStorage = {
      list: (folder) => base.list(folder),
      read: async (path, tag) => (path === "join" && isHidden ? null : base.read(path, tag)),
      write: async (path, bytes) => {
        if (path === "join") isHidden = false;
        return base.write(path, bytes);
      },
      delete: (path) => base.delete(path),
    };
    const laptop = await setup(undefined, phone.ai, { syncStorage: lagging });
    await laptop.engine.request("sync.setUp", { name: "laptop" });
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai, { syncStorage: base });
    expect(await again.engine.request("sync.now")).toMatchObject({ state: "ready" });
    await catchUp(again.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(again.engine));
    expect(await laptop.engine.request("sync.devices")).toMatchObject([{ name: "phone" }]);
  });

  it("is not trusted when it suddenly comes without a password", async () => {
    const { phone, storage } = await two();
    const stranger = await connected(undefined, { syncStorage: pretendStorage() });
    await stranger.platform.sync.create();
    storage.files.set("join", await stranger.platform.sync.wrap(null));
    const code = await phone.platform.sync.showCode();
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai, { syncStorage: storage });
    expect(await again.engine.request("sync.now")).toMatchObject({
      state: "paused",
      reason: "moved",
    });
    expect(await again.platform.sync.showCode()).toBe(code);
  });
});

describe("changing the password while others are looking", () => {
  /** A storage in which nothing can be deleted until `open` is called. */
  function held(base: SyncStorage) {
    let open = () => {};
    const shut = new Promise<void>((done) => {
      open = done;
    });
    let reached = () => {};
    const isWaiting = new Promise<void>((done) => {
      reached = done;
    });
    const storage: SyncStorage = {
      list: (folder) => base.list(folder),
      read: (path, tag) => base.read(path, tag),
      write: (path, bytes) => base.write(path, bytes),
      delete: async (path) => {
        reached();
        await shut;
        return base.delete(path);
      },
    };
    return { storage, open, isWaiting };
  }

  it("lets them in with the new one as soon as they are asked for it", async () => {
    const base = pretendStorage();
    const { storage, open: letGo, isWaiting } = held(base);
    const phone = await connected(undefined, { syncStorage: storage });
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const laptop = await setup(undefined, phone.ai, { syncStorage: base });
    await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    await catchUp(laptop.engine, phone.engine);

    const moving = phone.engine.request("sync.resetPassphrase", { next: "a brand new passphrase" });
    await isWaiting;
    expect(await laptop.engine.request("sync.now")).toMatchObject({ reason: "moved" });
    const state = await laptop.engine.request("sync.rejoin", {
      passphrase: "a brand new passphrase",
    });
    expect(state).toMatchObject({ state: "ready" });
    letGo();
    await moving;
    await tale(phone.engine, "Ada");
    await catchUp(phone.engine, laptop.engine);
    await catchUp(laptop.engine, phone.engine);
    expect(await library(laptop.engine)).toEqual(await library(phone.engine));
  });

  it("is finished at the next start when the app was closed in the middle", async () => {
    const { phone, laptop, storage } = await two();
    const { delete: remove } = storage;
    storage.delete = async () => {
      throw new Error("The app was closed");
    };
    await expect(
      phone.engine.request("sync.resetPassphrase", { next: "a brand new passphrase" }),
    ).rejects.toBeDefined();
    expect(await phone.platform.sync.hasRotation()).toBe(true);
    storage.delete = remove;
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai, { syncStorage: storage });
    expect(await again.engine.request("sync.now")).toMatchObject({ state: "ready" });
    expect(await again.platform.sync.hasRotation()).toBe(false);
    expect(await notes(again)).not.toContain("syncRotation");
    await laptop.engine.request("sync.rejoin", { passphrase: "a brand new passphrase" });
    await tale(again.engine, "Ada");
    await catchUp(again.engine, laptop.engine);
    expect(await library(laptop.engine)).toEqual(await library(again.engine));
  });
});

describe("turning sync off", () => {
  it("takes the device off the others' lists", async () => {
    const { phone, laptop } = await two();
    await laptop.engine.request("sync.leave");
    await phone.engine.request("sync.now");
    expect(await phone.engine.request("sync.devices")).toMatchObject([
      { name: "laptop", isRemoved: true },
    ]);
  });

  it("doesn't delete a copy that other devices still use", async () => {
    const { phone, laptop, storage } = await two();
    await expect(laptop.engine.request("sync.leave", { deleteCopy: true })).rejects.toMatchObject({
      code: "INVALID",
    });
    expect(await laptop.engine.request("sync.status")).toMatchObject({ state: "ready" });
    await laptop.engine.request("sync.leave");
    await phone.engine.request("sync.now");
    await phone.engine.request("sync.leave", { deleteCopy: true });
    expect([...storage.files.keys()]).toEqual([]);
  });
});

describe("unlocking the saved keys", () => {
  it("starts sync without being asked", async () => {
    const storage = pretendStorage();
    const first = await connected(undefined, { syncStorage: storage });
    await first.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    await first.engine.request("keys.setPassphrase", { passphrase: "lock the keys" });
    await first.platform.close();
    const again = await setup(first.dir, first.ai, { syncStorage: storage });
    const isReady = new Promise<void>((done) => {
      again.engine.on("sync", ({ state }) => {
        if (state === "ready") done();
      });
    });
    await again.engine.request("keys.unlock", { passphrase: "lock the keys" });
    await isReady;
  });
});
