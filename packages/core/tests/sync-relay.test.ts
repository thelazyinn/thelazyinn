import { parseCode } from "knapsync";
import { pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { connected, PASSPHRASE } from "./engine-setup.js";

describe("the relay address", () => {
  it("saves a custom one and puts it in new sync codes", async () => {
    const { engine, platform } = await connected(undefined, { syncStorage: pretendStorage() });
    expect(await engine.request("sync.relay")).toEqual({
      address: "",
      isCustom: false,
      active: "",
    });
    await expect(engine.request("sync.setRelay", { address: "not a host" })).rejects.toThrow();

    const saved = await engine.request("sync.setRelay", { address: "https://relay.myinn.org/" });
    expect(saved).toEqual({ address: "relay.myinn.org", isCustom: true, active: "" });

    await engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
    expect((await parseCode(await platform.sync.showCode())).relay).toBe("relay.myinn.org");
    expect((await engine.request("sync.relay")).active).toBe("relay.myinn.org");
  });

  it("uses the configured default, can be turned off, and resets", async () => {
    const { engine, platform } = await connected(undefined, {
      syncStorage: pretendStorage(),
      syncRelay: "relay.thelazyinn.app",
    });
    const usual = { address: "relay.thelazyinn.app", isCustom: false, active: "" };
    expect(await engine.request("sync.relay")).toEqual(usual);
    expect(await engine.request("sync.setRelay", { address: "" })).toEqual({
      address: "",
      isCustom: true,
      active: "",
    });
    await engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
    expect((await parseCode(await platform.sync.showCode())).relay).toBe("");
    expect(await engine.request("sync.setRelay", { address: null })).toEqual(usual);
  });
});

describe("a sync that an addon held", () => {
  it("stops, and says which addon it was", async () => {
    const dir = await (async () => {
      const first = await connected(undefined, { syncStorage: pretendStorage() });
      await first.engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
      const store = new Store(first.platform.db);
      await store.batch([
        {
          sql: "INSERT INTO device_settings (key, valueJson, updatedAt) VALUES ('syncStorage', ?, 0)",
          params: [
            JSON.stringify({ kind: "addon", addonId: "a.b", providerId: "mem", name: "Vault" }),
          ],
        },
      ]);
      first.platform.close();
      return first.dir;
    })();
    const { engine } = await connected(dir);
    expect(await engine.request("sync.storage")).toEqual({ kind: "addon", name: "Vault" });
    expect(await engine.request("sync.status")).toMatchObject({
      state: "paused",
      reason: "storage",
    });
  });
});
