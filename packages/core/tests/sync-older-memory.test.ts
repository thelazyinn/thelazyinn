/** Sync between this version and a device whose app doesn't know story memory yet. */
import { pretendStorage } from "knapsync/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connected, PASSPHRASE, say, setup, tale, words } from "./engine-setup.js";
import { catchUp } from "./sync-setup.js";

const old = vi.hoisted(() => ({ isOld: false }));

vi.mock("../src/sync/kinds.js", async (load) => {
  const real = await load<typeof import("../src/sync/kinds.js")>();
  const syncKinds: typeof real.syncKinds = (...given) => {
    const kinds = real.syncKinds(...given);
    if (!old.isOld) return kinds;
    return kinds.filter((kind) => kind.kind !== "memory");
  };
  return { ...real, syncKinds };
});

afterEach(() => {
  old.isOld = false;
});

const LAPTOP = { name: "laptop", passphrase: PASSPHRASE };
const KIND = { app: "desktop", os: "mac" } as const;

describe("a remembered story and an older device", () => {
  it("goes on over there, and its memory is there once that device is updated", async () => {
    const shared = pretendStorage();
    old.isOld = true;
    const older = await connected(undefined, { syncStorage: shared });
    await older.engine.request("sync.setUp", { ...LAPTOP, kind: KIND });
    const chatId = await tale(older.engine, "Mara");
    await older.engine.request("sync.now");
    old.isOld = false;
    const newer = await setup(undefined, older.ai, { syncStorage: shared });
    await newer.engine.request("sync.join", { ...LAPTOP, name: "new", kind: KIND });
    await catchUp(newer.engine, older.engine);

    await newer.engine.request("memory.save", { chatId, fact: "Mara hates fish." });
    await newer.engine.request("turn.send", { chatId, text: "From the new one", noReply: true });
    await catchUp(newer.engine, older.engine);
    const texts = async (engine: typeof older.engine) =>
      (await engine.request("messages.page", { chatId })).messages.map(words);
    expect(await texts(older.engine)).toContain("From the new one");
    await say(older.engine, chatId, "From the old one");
    await catchUp(older.engine, newer.engine);
    expect(await texts(newer.engine)).toContain("From the old one");

    await older.platform.close();
    const updated = await setup(older.dir, older.ai, { syncStorage: shared });
    await catchUp(updated.engine, newer.engine);
    await catchUp(newer.engine, updated.engine);
    for (const { engine } of [updated, newer]) {
      expect(await engine.request("sync.conflicts")).toEqual([]);
      const { facts } = await engine.request("memory.read", { chatId });
      expect(facts.map((one) => one.fact)).toEqual(["Mara hates fish."]);
    }
  });
});
