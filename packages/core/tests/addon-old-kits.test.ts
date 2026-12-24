import { defineAddon, type Inn } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { matchesSdk, readManifest } from "../src/addons/manifest.js";
import { Store } from "../src/db/store.js";
import type { Engine } from "../src/index.js";
import { connected } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

const ID = "test.addon";
/** As the dice and trackers had it that came with the app until 0.5. */
const madeFor03 = {
  id: "thelazyinn.old-tools",
  name: "Old tools",
  version: "0.1.0",
  sdkVersion: "^0.3.0",
  stateVersion: 2,
  license: "AGPL-3.0-or-later",
  icon: "lucide:dices",
  worksIn: ["story"],
  permissions: ["prompt"],
  tools: [{ name: "roll_dice", label: "Roll dice", description: "The AI rolls dice." }],
};

async function install(engine: Engine, code: string, more: Record<string, unknown> = {}) {
  const manifest = {
    id: ID,
    name: "Old one",
    version: "1.0.0",
    sdkVersion: "^0.4.0",
    worksIn: ["story"],
    permissions: ["prompt", "story.read"],
    ...more,
  };
  const file = new Blob([
    zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "main.js": strToU8(code),
    }) as Uint8Array<ArrayBuffer>,
  ]);
  const seen = await engine.request("addons.inspect", { file });
  await engine.request("addons.install", { id: seen.id });
}

const listed = async (engine: Engine) =>
  (await engine.request("addons.list")).find((addon) => addon.id === ID);

describe("addon kit versions", () => {
  it("accepts 0.5, and the last 0.4 and 0.3", () => {
    for (const range of ["^0.5.0", "^0.4.0", "^0.3.0"]) expect(matchesSdk(range)).toBe(true);
    for (const range of ["^0.6.0", "^0.2.0", "^1.0.0"]) expect(matchesSdk(range)).toBe(false);
  });

  it("still loads a 0.3 addon", () => {
    expect(readManifest(madeFor03, true).id).toBe(madeFor03.id);
  });

  it.each([
    ["memory", "deciding what the AI remembers"],
    ["image", "making pictures for the app"],
    ["sync", "storing sync files"],
  ])("refuses the %s slot and says what it was", (slot, words) => {
    expect(() => readManifest({ ...madeFor03, slots: [slot] }, true)).toThrow(words);
  });

  it("keeps an installed addon with a removed slot, off, and says why", async () => {
    const sandbox = testSandbox();
    const { engine, platform } = await connected(undefined, { sandbox });
    await install(engine, sandbox.add(defineAddon({ register: () => {} })));
    const store = new Store(platform.db);
    await store.batch([
      {
        sql: "UPDATE addons SET manifestJson = json_set(manifestJson, '$.slots', json('[\"sync\"]')) WHERE id = ?",
        params: [ID],
      },
    ]);
    expect(await listed(engine)).toMatchObject({
      status: "needsUpdate",
      isEnabled: false,
      removedUses: ["storing sync files"],
    });
    await expect(engine.request("addons.setEnabled", { id: ID, isEnabled: true })).rejects.toThrow(
      "needs an update",
    );
  });

  it.each([
    ["change", "prompt"],
    ["change", "tools"],
    ["change", "toolCall"],
    ["change", "toolResult"],
    ["slots", "memory"],
    ["slots", "pictureWriter"],
    ["slots", "painter"],
    ["slots", "sync"],
  ] as const)("stops an addon that uses inn.%s.%s, and names it", async (group, name) => {
    const sandbox = testSandbox();
    const { engine } = await connected(undefined, { sandbox });
    const code = sandbox.add(
      defineAddon({
        register(inn: Inn) {
          const old = inn[group] as unknown as Record<string, (value: unknown) => void>;
          old[name]?.(() => undefined);
        },
      }),
    );
    await install(engine, code).catch(() => undefined);
    const addon = await listed(engine);
    expect(addon?.status).not.toBe("running");
    expect(addon?.lastError?.message).toContain(`inn.${group}.${name}`);
  });
});
