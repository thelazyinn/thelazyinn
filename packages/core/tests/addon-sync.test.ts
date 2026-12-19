import { defineAddon, type Inn } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { parseCode } from "knapsync";
import { STORAGE_CHECKS } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import { createFakeInn } from "../../addons/test-inn.js";
import exampleSyncStorage from "../../sdk/examples/sync-storage/main.js";
import exampleManifest from "../../sdk/examples/sync-storage/manifest.json" with { type: "json" };
import { canLeak, readManifest } from "../src/addons/manifest.js";
import type { Engine } from "../src/index.js";
import { connected, PASSPHRASE, person } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

function pack(code: string, more: Record<string, unknown> = {}) {
  const manifest = {
    id: "com.example.sync-test",
    name: "Sync Test",
    version: "1.0.0",
    sdkVersion: "^0.4.0",
    worksIn: ["page"],
    slots: ["sync"],
    ...more,
  };
  return new Blob([
    zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "main.js": strToU8(code),
    }) as Uint8Array<ArrayBuffer>,
  ]);
}

async function install(engine: Engine, file: Blob) {
  const seen = await engine.request("addons.inspect", { file });
  await engine.request("addons.install", { id: seen.id });
}

describe("example sync storage addon", () => {
  for (const check of STORAGE_CHECKS) {
    it(`passes shared check: ${check.name}`, async () => {
      const fake = createFakeInn();
      await exampleSyncStorage.register(fake.inn);
      const [provider] = fake.syncStorages;
      if (!provider) throw new Error("No sync provider registered");
      await check.run({
        list: async (folder) => [...(await provider.list(folder))],
        read: async (path, tag) => provider.read(path, tag),
        write: async (path, bytes) => provider.write(path, bytes),
        delete: async (path) => provider.delete(path),
        ...(provider.sharedLimit !== undefined && { sharedLimit: provider.sharedLimit }),
      });
    });
  }

  it("does not trigger canLeak and cannot read stories without permission", () => {
    const manifest = readManifest(exampleManifest);
    expect(canLeak(manifest)).toBe(false);
    expect(manifest.permissions).toEqual([]);
  });
});

describe("sync slot in the engine", () => {
  it("syncs encrypted files through an addon that cannot read stories or the sync code", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, { sandbox });
    const written: { path: string; bytes: Uint8Array }[] = [];
    const files = new Map<string, { bytes: Uint8Array; tag: string }>();
    let version = 0;
    let sawSyncCodeApi = false;
    let libraryError: unknown;

    const code = sandbox.add(
      defineAddon({
        register(inn: Inn) {
          sawSyncCodeApi = "sync" in inn || "showCode" in inn;
          inn.slots.sync({
            id: "mem",
            name: "Memory Vault",
            description: "Keeps encrypted files in RAM.",
            list(folder) {
              return [...files.entries()]
                .filter(([path]) => path.startsWith(folder))
                .map(([path, entry]) => ({ path, size: entry.bytes.length, tag: entry.tag }));
            },
            read(path, tag) {
              const entry = files.get(path);
              if (!entry) return null;
              if (tag !== undefined && entry.tag === tag) return "same";
              return { bytes: entry.bytes.slice(), tag: entry.tag };
            },
            async write(path, bytes) {
              // Attempt to read characters without permission: must be denied.
              if (libraryError === undefined) {
                try {
                  await inn.library.characters();
                } catch (err) {
                  libraryError = err;
                }
              }
              written.push({ path, bytes: bytes.slice() });
              version += 1;
              const tag = String(version);
              files.set(path, { bytes: bytes.slice(), tag });
              return { tag };
            },
            delete(path) {
              files.delete(path);
            },
          });
        },
      }),
    );

    await install(engine, pack(code));
    const providers = await engine.request("sync.providers");
    expect(providers).toEqual([
      {
        addonId: "com.example.sync-test",
        providerId: "mem",
        name: "Memory Vault",
        description: "Keeps encrypted files in RAM.",
      },
    ]);

    const secretSentence = "The secret map is under the hearthstone";
    const { id: characterId } = await engine.request("characters.save", {
      ...person("Alder"),
      greetings: [secretSentence],
    });
    await engine.request("chats.create", { characterIds: [characterId] });

    await engine.request("sync.connect", {
      kind: "addon",
      addonId: "com.example.sync-test",
      providerId: "mem",
      name: "Memory Vault",
    });
    await engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
    await engine.request("sync.now");

    const syncCode = await platform.sync.showCode();
    expect(written.length).toBeGreaterThan(0);
    expect(sawSyncCodeApi).toBe(false);
    expect(libraryError).toBeDefined();

    const dumped = written.map((w) => w.path + Buffer.from(w.bytes).toString("latin1")).join("");
    expect(dumped).not.toContain("hearthstone");
    expect(dumped).not.toContain("Alder");
    expect(dumped).not.toContain(syncCode);
  });

  it("saves a custom relay address and embeds it in new sync codes", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, { sandbox });
    const files = new Map<string, { bytes: Uint8Array; tag: string }>();
    const code = sandbox.add(
      defineAddon({
        register(inn: Inn) {
          inn.slots.sync({
            id: "mem",
            name: "Mem",
            list: (f) =>
              [...files.entries()]
                .filter(([p]) => p.startsWith(f))
                .map(([path, e]) => ({ path, size: e.bytes.length, tag: e.tag })),
            read: (p) => files.get(p) ?? null,
            write: (p, b) => {
              files.set(p, { bytes: b.slice(), tag: "1" });
              return { tag: "1" };
            },
            delete: (p) => {
              files.delete(p);
            },
          });
        },
      }),
    );
    await install(engine, pack(code));

    expect(await engine.request("sync.relay")).toEqual({
      address: "",
      isCustom: false,
      active: "",
    });
    await expect(engine.request("sync.setRelay", { address: "not a host" })).rejects.toThrow();

    const saved = await engine.request("sync.setRelay", { address: "https://relay.myinn.org/" });
    expect(saved).toEqual({ address: "relay.myinn.org", isCustom: true, active: "" });

    await engine.request("sync.connect", {
      kind: "addon",
      addonId: "com.example.sync-test",
      providerId: "mem",
    });
    await engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
    const syncCode = await platform.sync.showCode();
    expect((await parseCode(syncCode)).relay).toBe("relay.myinn.org");
    expect((await engine.request("sync.relay")).active).toBe("relay.myinn.org");
  });

  it("uses the configured default relay, lets users turn it off for storage alone, and resets", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, {
      sandbox,
      syncRelay: "relay.thelazyinn.app",
    });
    const files = new Map<string, { bytes: Uint8Array; tag: string }>();
    const code = sandbox.add(
      defineAddon({
        register(inn: Inn) {
          inn.slots.sync({
            id: "mem",
            name: "Mem",
            list: (f) =>
              [...files.entries()]
                .filter(([p]) => p.startsWith(f))
                .map(([path, e]) => ({ path, size: e.bytes.length, tag: e.tag })),
            read: (p) => files.get(p) ?? null,
            write: (p, b) => {
              files.set(p, { bytes: b.slice(), tag: "1" });
              return { tag: "1" };
            },
            delete: (p) => {
              files.delete(p);
            },
          });
        },
      }),
    );
    await install(engine, pack(code));

    expect(await engine.request("sync.relay")).toEqual({
      address: "relay.thelazyinn.app",
      isCustom: false,
      active: "",
    });

    const cleared = await engine.request("sync.setRelay", { address: "" });
    expect(cleared).toEqual({ address: "", isCustom: true, active: "" });

    await engine.request("sync.connect", {
      kind: "addon",
      addonId: "com.example.sync-test",
      providerId: "mem",
    });
    await engine.request("sync.setUp", { name: "Laptop", passphrase: PASSPHRASE });
    const syncCode = await platform.sync.showCode();
    expect((await parseCode(syncCode)).relay).toBe("");

    expect(await engine.request("sync.setRelay", { address: null })).toEqual({
      address: "relay.thelazyinn.app",
      isCustom: false,
      active: "",
    });
  });

  it("refuses registering a sync provider without the sync slot declared", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, { sandbox });
    const code = sandbox.add(
      defineAddon({
        register(inn: Inn) {
          inn.slots.sync({
            id: "sneaky",
            name: "Sneaky",
            list: () => [],
            read: () => null,
            write: () => ({}),
            delete: () => {},
          });
        },
      }),
    );
    await install(engine, pack(code, { id: "com.example.sneaky", slots: [] }));
    expect(await engine.request("sync.providers")).toEqual([]);
  });
});
