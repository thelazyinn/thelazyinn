import { describe, expect, it } from "vitest";
import { createSyncBridge } from "../src/sync-bridge.js";
import { generateDeviceKey, VaultCore, type VaultStorage } from "../src/vault-core.js";

function memoryVault() {
  let file: Uint8Array | undefined;
  let key: CryptoKey | undefined;
  const storage: VaultStorage = {
    read: async () => file,
    write: async (bytes) => {
      file = bytes;
    },
    remove: async () => {
      file = undefined;
    },
    deviceKey: async (create) => {
      if (!key && create) key = await generateDeviceKey(false);
      return key;
    },
    removeDeviceKey: async () => {
      key = undefined;
    },
  };
  return new VaultCore(storage);
}

/** Two devices holding the same sync code. */
async function pair() {
  const one = memoryVault();
  const other = memoryVault();
  const first = createSyncBridge(one);
  const second = createSyncBridge(other);
  await first.create();
  await second.join(await first.showCode());
  return { one, other, first, second };
}

describe("sealed keys", () => {
  it("carry a connection's key to another device that has the code", async () => {
    const { one, other, first, second } = await pair();
    await one.saveSecret("c1", {
      secret: "sk-123",
      origin: "https://api.example.com",
      headerName: "authorization",
      headerPrefix: "Bearer ",
    });
    const sealed = await first.sealSecret("connection", "c1", "");
    expect(sealed).not.toBeNull();
    expect(sealed).not.toContain("sk-123");
    await second.openSecret("connection", "c1", "", sealed as string);
    expect(await other.readKey("c1")).toEqual({
      secret: "sk-123",
      origin: "https://api.example.com",
      headerName: "authorization",
      headerPrefix: "Bearer ",
    });
  });

  it("carry an addon secret with the site it is bound to", async () => {
    const { one, other, first, second } = await pair();
    await one.setAddonSecret("addon", "token", "abc", "api.example.com");
    const sealed = await first.sealSecret("addon", "addon", "token");
    await second.openSecret("addon", "addon", "token", sealed as string);
    expect(await other.listAddonSecrets("addon")).toEqual([
      { name: "token", host: "api.example.com" },
    ]);
  });

  it("are null when there is nothing to seal, and never carry a storage login", async () => {
    const { one, first } = await pair();
    expect(await first.sealSecret("connection", "none", "")).toBeNull();
    expect(await first.sealSecret("addon", "none", "token")).toBeNull();
    await one.saveSecret("bucket", {
      secret: "s",
      origin: "https://s3.example.com",
      headerName: "x",
      s3: { accessKeyId: "a", region: "r" },
    });
    expect(await first.sealSecret("connection", "bucket", "")).toBeNull();
  });

  it("can't be opened under another code, or as another secret", async () => {
    const { one, first, second } = await pair();
    await one.saveSecret("c1", { secret: "k", origin: "https://a.example", headerName: "x" });
    const sealed = (await first.sealSecret("connection", "c1", "")) as string;
    await expect(second.openSecret("connection", "c2", "", sealed)).rejects.toMatchObject({
      code: "BAD_SECRET",
    });
    const stranger = createSyncBridge(memoryVault());
    await stranger.create();
    await expect(stranger.openSecret("connection", "c1", "", sealed)).rejects.toMatchObject({
      code: "BAD_SECRET",
    });
  });
});

describe("the sync code", () => {
  it("is locked with a passphrase by the device layer and opened by another one", async () => {
    const { first } = await pair();
    const wrapped = await first.wrap("a long passphrase", 1_000);
    const joiner = createSyncBridge(memoryVault());
    await expect(joiner.joinWrapped(wrapped, "not it at all")).rejects.toMatchObject({
      code: "WRONG_PASSPHRASE",
    });
    expect(await joiner.status()).toBe("none");
    await joiner.joinWrapped(wrapped, "a long passphrase");
    expect(await joiner.showCode()).toBe(await first.showCode());
    expect(await joiner.checkWrapped(wrapped, "a long passphrase")).toEqual({ isOwn: true });
  });

  it("is told apart from one this device has moved on from", async () => {
    const { first, second } = await pair();
    const wrapped = await first.wrap("a long passphrase", 1_000);
    await second.create();
    expect(await second.checkWrapped(wrapped, "a long passphrase")).toEqual({ isOwn: false });
  });

  it("moves to a new code only when told, and a half-done move can be repeated", async () => {
    const { first } = await pair();
    const before = await first.showCode();
    const wrapped = await first.stageRotation("a long passphrase", undefined, 1_000);
    expect(await first.hasRotation()).toBe(true);
    expect(await first.showCode()).toBe(before);

    const joiner = createSyncBridge(memoryVault());
    await joiner.joinWrapped(wrapped, "a long passphrase");
    await first.commitRotation();
    expect(await first.hasRotation()).toBe(false);
    expect(await first.showCode()).toBe(await joiner.showCode());
    expect(await first.showCode()).not.toBe(before);
    await expect(first.commitRotation()).rejects.toMatchObject({ code: "SECRET_NOT_FOUND" });

    await first.stageRotation("a long passphrase", undefined, 1_000);
    await first.cancelRotation();
    expect(await first.hasRotation()).toBe(false);
  });

  it("won't open a synced secret through the general open", async () => {
    const { one, first } = await pair();
    await one.saveSecret("c1", { secret: "k", origin: "https://a.example", headerName: "x" });
    const sealed = (await first.sealSecret("connection", "c1", "")) as string;
    const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
    await expect(first.open("secret/connection/c1/", bytes)).rejects.toMatchObject({
      code: "BAD_SECRET",
    });
  });
});
