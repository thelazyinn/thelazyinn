import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import { connected, PASSPHRASE, say, setup, tale, words } from "./engine-setup.js";
import { catchUp, two } from "./sync-setup.js";

const rows = (side: { platform: Awaited<ReturnType<typeof setup>>["platform"] }) =>
  side.platform.db.query("main", "SELECT ownerKind, ownerId, name, sealed FROM synced_secrets");

describe("keys that travel with sync", () => {
  it("stay on their device until the switch is turned on", async () => {
    const { phone, laptop } = await two();
    await catchUp(phone.engine, laptop.engine);
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    expect(await rows(phone)).toEqual([]);
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(false);
  });

  it("reach the other device sealed, with the models fetched, once the switch is on", async () => {
    const { phone, laptop } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);

    expect(await laptop.engine.request("sync.secrets")).toBe(true);
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(true);
    const listed = await laptop.engine.request("connections.list");
    expect(listed).toMatchObject([{ id: phone.connectionId, hasKey: true }]);
    // Arriving work finishes in the background, so look until it has.
    await expect
      .poll(async () => {
        const models = await laptop.engine.request("models.list", {
          connectionId: phone.connectionId,
        });
        return models.length;
      })
      .toBeGreaterThan(0);
    for (const row of await rows(phone)) expect(JSON.stringify(row)).not.toContain("secret-key");
  });

  it("follow a key that is changed later", async () => {
    const { phone, laptop } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    await phone.engine.request("connections.save", {
      id: phone.connectionId,
      name: "Test service",
      protocol: "openai-completions",
      baseUrl: phone.ai.url,
      usesKey: true,
      key: "wrong",
    });
    await catchUp(phone.engine, laptop.engine);
    // The fake service refuses the key "wrong", so the laptop now holds it.
    await expect(
      laptop.engine.request("connections.test", { id: phone.connectionId }),
    ).rejects.toBeDefined();
  });

  it("are taken off storage when the switch is turned off, and stay on the devices", async () => {
    const { phone, laptop } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    await laptop.engine.request("sync.setSecrets", { on: false });
    await catchUp(laptop.engine, phone.engine);
    expect(await rows(phone)).toEqual([]);
    expect(await rows(laptop)).toEqual([]);
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    expect(await phone.platform.vault.hasSecret(phone.connectionId)).toBe(true);
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(true);
  });

  it("are not sent for a service on this device or network", async () => {
    const storage = pretendStorage();
    const phone = await connected(undefined, { syncStorage: storage, syncLocalConnections: false });
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const laptop = await setup(undefined, phone.ai, {
      syncStorage: storage,
      syncLocalConnections: false,
    });
    await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    await phone.engine.request("sync.now");
    const [asked] = await phone.engine.request("sync.devices");
    await phone.engine.request("sync.allow", { deviceId: asked?.id ?? "" });
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    expect(await rows(phone)).toEqual([]);
    expect(await laptop.engine.request("connections.list")).toEqual([]);
  });

  it("are left behind when sync is turned off, so saving a key still works", async () => {
    const { phone } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await phone.engine.request("sync.leave");
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    expect(await rows(phone)).toEqual([]);
    await phone.engine.request("connections.save", {
      id: phone.connectionId,
      name: "Test service",
      protocol: "openai-completions",
      baseUrl: phone.ai.url,
      usesKey: true,
      key: "another-key",
    });
    expect(await phone.platform.vault.hasSecret(phone.connectionId)).toBe(true);
  });

  it("don't sync for more kinds of address on a home network", async () => {
    const storage = pretendStorage();
    const phone = await connected(undefined, { syncStorage: storage, syncLocalConnections: false });
    for (const baseUrl of [
      "http://nas.lan:11434/v1",
      "http://box.home.arpa/v1",
      "http://100.100.1.2:8080/v1",
      "http://[fd12::1]:8080/v1",
    ]) {
      await phone.engine.request("connections.save", {
        name: baseUrl,
        protocol: "openai-completions",
        baseUrl,
        usesKey: false,
      });
    }
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const laptop = await setup(undefined, phone.ai, {
      syncStorage: storage,
      syncLocalConnections: false,
    });
    await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    await phone.engine.request("sync.now");
    const [asked] = await phone.engine.request("sync.devices");
    await phone.engine.request("sync.allow", { deviceId: asked?.id ?? "" });
    await catchUp(phone.engine, laptop.engine);
    const names = (await laptop.engine.request("connections.list")).map((c) => c.name);
    expect(names.filter((name) => name.startsWith("http"))).toEqual([]);
  });

  it("arrive once the saved keys are unlocked", async () => {
    const storage = pretendStorage();
    const phone = await connected(undefined, { syncStorage: storage });
    await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-locked-"));
    const first = await setup(dir, phone.ai, { syncStorage: storage });
    await first.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    await phone.engine.request("sync.now");
    const [asked] = await phone.engine.request("sync.devices");
    await phone.engine.request("sync.allow", { deviceId: asked?.id ?? "" });
    await catchUp(first.engine, phone.engine);
    await first.engine.request("keys.setPassphrase", { passphrase: "lock the keys" });
    await first.platform.close();

    const laptop = await setup(dir, phone.ai, { syncStorage: storage });
    expect(await laptop.engine.request("keys.status")).toBe("locked");
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(false);

    await laptop.engine.request("keys.unlock", { passphrase: "lock the keys" });
    await catchUp(phone.engine, laptop.engine);
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(true);
  });

  it("are fetched when a reply needs one, and the reply says why when it can't", async () => {
    const { phone, laptop } = await two();
    const chatId = await tale(laptop.engine, "Ada");
    const refused = await say(laptop.engine, chatId, "Hello");
    expect(refused.error).toMatchObject({ code: "KEY_MISSING", details: { keySync: "off" } });

    // Turned on at the phone, and not yet heard of at the laptop.
    await phone.engine.request("sync.setSecrets", { on: true });
    await phone.engine.request("sync.now");
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(false);
    const answered = await say(laptop.engine, chatId, "Hello again");
    expect(answered.status).toBe("complete");
    expect(await laptop.platform.vault.hasSecret(phone.connectionId)).toBe(true);
    const { messages } = await laptop.engine.request("chats.open", { id: chatId });
    expect(words(messages.at(-1))).not.toBe("");
  });
});
