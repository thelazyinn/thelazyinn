/** Sync between this version and a device that still runs 0.4, which knows no services. */
import { pretendStorage } from "knapsync/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/index.js";
import { connected, PASSPHRASE, setup } from "./engine-setup.js";
import { catchUp } from "./sync-setup.js";

const old = vi.hoisted(() => ({ isOld: false }));

vi.mock("../src/sync/kinds.js", async (load) => {
  const real = await load<typeof import("../src/sync/kinds.js")>();
  const syncKinds: typeof real.syncKinds = (...given) => {
    const kinds = real.syncKinds(...given);
    if (!old.isOld) return kinds;
    return kinds.map((kind) => ({
      ...kind,
      tables: kind.tables.map((table) =>
        table.table === "connections"
          ? { ...table, columns: table.columns.filter((column) => column !== "service") }
          : table,
      ),
    }));
  };
  return { ...real, syncKinds };
});

afterEach(() => {
  old.isOld = false;
});

const connections = async (engine: Engine) =>
  Object.fromEntries((await engine.request("connections.list")).map((row) => [row.name, row]));
const LAPTOP = { name: "laptop", passphrase: PASSPHRASE };
const KIND = { app: "desktop", os: "mac" } as const;

async function mixed() {
  const shared = pretendStorage();
  old.isOld = true;
  const older = await connected(undefined, { syncStorage: shared });
  await older.engine.request("sync.setUp", { ...LAPTOP, kind: KIND });
  old.isOld = false;
  const newer = await setup(undefined, older.ai, { syncStorage: shared });
  await newer.engine.request("sync.join", { ...LAPTOP, name: "new", kind: KIND });
  await catchUp(newer.engine, older.engine);
  return { older, newer };
}

const router = {
  name: "Router",
  protocol: "openai-completions",
  baseUrl: "https://openrouter.ai/api/v1",
  usesKey: false,
} as const;

describe("a connection and an older device", () => {
  it("made or changed on the older one arrives, and its service is found by its address", async () => {
    const { older, newer } = await mixed();
    const { id } = await older.engine.request("connections.save", router);
    await catchUp(older.engine, newer.engine);
    expect((await connections(newer.engine)).Router?.service).toBe("openrouter");

    await older.engine.request("connections.save", {
      ...router,
      id,
      baseUrl: "https://api.openai.com/v1",
    });
    await catchUp(older.engine, newer.engine);
    expect((await connections(newer.engine)).Router).toMatchObject({
      service: "openai",
      baseUrl: "https://api.openai.com/v1",
    });
  });

  it("made on the newer one waits at the older one, and nothing there is lost or stuck", async () => {
    const { older, newer } = await mixed();
    await newer.engine.request("connections.save", { ...router, service: "openrouter" });
    await newer.engine.request("personas.save", { name: "Pat", description: "", looks: "" });
    await catchUp(newer.engine, older.engine);
    expect(Object.keys(await connections(older.engine))).toEqual(["Test service"]);
    expect((await older.engine.request("personas.list")).map((row) => row.name)).toContain("Pat");
    expect(Object.keys(await connections(newer.engine)).sort()).toEqual(["Router", "Test service"]);
  });
});
