/** A sync password that comes and goes while other devices carry on without having noticed. */
import { StorageError, type SyncStorage } from "knapsync";
import { pretendStorage } from "knapsync/testing";
import { describe, expect, it } from "vitest";
import { setup } from "./engine-setup.js";
import { catchUp, two } from "./sync-setup.js";

type World = Awaited<ReturnType<typeof two>>;
const joinFile = ({ storage }: Pick<World, "storage">) =>
  JSON.parse(new TextDecoder().decode(storage.files.get("join"))) as { v: number; code?: string };

/** Whether a device that knows only the storage can join, and gets the phone's key. */
async function strangerGetsKey({ storage, phone }: World): Promise<boolean> {
  const stranger = await setup(undefined, phone.ai, { syncStorage: storage });
  await stranger.engine.request("sync.join", { name: "stranger", passphrase: null });
  await stranger.engine.request("sync.now");
  return stranger.platform.vault.hasSecret(phone.connectionId);
}

/** A phone whose way to the storage can be cut. */
async function cuttable() {
  const storage = pretendStorage();
  const line = { isCut: false, after: (_op: string, _path: string) => {} };
  const over =
    <A extends unknown[], R>(op: string, work: (path: string, ...rest: A) => Promise<R>) =>
    async (path: string, ...rest: A) => {
      if (line.isCut) throw new StorageError("offline", "No connection");
      const result = await work(path, ...rest);
      line.after(op, path);
      return result;
    };
  const phoneStorage: SyncStorage = {
    list: over("list", storage.list),
    read: over("read", storage.read),
    write: over("write", storage.write),
    delete: over("delete", storage.delete),
  };
  return { ...(await two(storage, phoneStorage)), line };
}

describe("taking the password off", () => {
  it("keeps keys at home, whatever another device does at that moment", async () => {
    const world = await cuttable();
    const { phone, laptop, line, code } = world;
    // The phone turns keys on, and hears nothing of the laptop until later.
    await phone.engine.request("sync.setSecrets", { on: true });
    line.isCut = true;
    await laptop.engine.request("sync.removePassphrase");
    line.isCut = false;
    expect(joinFile(world)).toMatchObject({ v: 2 });
    expect(joinFile(world).code).not.toBe(code);
    await phone.engine.request("sync.now");
    await catchUp(phone.engine, laptop.engine);
    expect(await strangerGetsKey(world)).toBe(false);

    // Once its user agrees to a sync without a password, keys are off there too.
    expect(await phone.engine.request("sync.rejoin", {})).toMatchObject({ state: "ready" });
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    await expect(phone.engine.request("sync.setSecrets", { on: true })).rejects.toMatchObject({
      code: "INVALID",
    });
    await catchUp(phone.engine, laptop.engine);
    expect(await strangerGetsKey(world)).toBe(false);
  });

  it("gives way to a device that moved everyone on in the meantime", async () => {
    const world = await cuttable();
    const { storage, phone, laptop, line } = world;
    line.after = (op, path) => {
      if (op === "write" && path.endsWith("/moved")) line.isCut = true;
    };
    await expect(phone.engine.request("sync.removePassphrase")).rejects.toThrow();
    line.after = () => {};
    await laptop.engine.request("sync.now");
    await laptop.engine.request("sync.rejoin", {});
    await laptop.engine.request("sync.resetPassphrase", { next: "brand new one" });
    const file = storage.files.get("join");
    line.isCut = false;
    // Looks at storage by itself, at the same time as the user does.
    await phone.engine.request("sync.listen", { on: true });
    expect(await phone.engine.request("sync.now")).toMatchObject({ reason: "moved" });
    expect(storage.files.get("join")).toEqual(file);
    expect(await laptop.engine.request("sync.now")).toMatchObject({ state: "ready" });
    await phone.engine.request("sync.rejoin", { passphrase: "brand new one" });
    await catchUp(phone.engine, laptop.engine);
    expect(await phone.engine.request("sync.now")).toMatchObject({ state: "ready" });
  });

  it("is finished after a lost connection, whatever looks at storage first", async () => {
    const world = await two();
    const { storage, phone, laptop } = world;
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    const remove = storage.delete;
    storage.delete = () => Promise.reject(new Error("offline"));
    await expect(phone.engine.request("sync.removePassphrase")).rejects.toThrow();
    storage.delete = remove;
    // Opening the sync screen looks at storage by itself.
    await phone.engine.request("sync.listen", { on: true });
    await expect
      .poll(async () => (await phone.engine.request("sync.status")).state, { timeout: 5000 })
      .toBe("ready");
    expect(await phone.engine.request("sync.now")).toMatchObject({ state: "ready" });
    expect(joinFile(world).code).toBe(await phone.platform.sync.showCode());
    const space = await phone.platform.sync.space();
    expect(storage.files.has(`${space}/devices/moved`)).toBe(false);
    await laptop.engine.request("sync.now");
    expect(await laptop.engine.request("sync.rejoin", { passphrase: null })).toMatchObject({
      state: "ready",
    });
  });
});

describe("adding a password", () => {
  it("waits for pictures that only the storage still has", async () => {
    const storage = pretendStorage();
    const { phone } = await two(storage);
    await phone.engine.request("sync.now");
    const { platform } = phone;
    const hash = "0".repeat(64);
    await platform.db.batch("main", [
      {
        sql: "INSERT INTO knapsync_files (hash, byteSize, isUploaded, isWanted) VALUES (?, 5, 1, 1)",
        params: [hash],
      },
    ]);
    const code = await platform.sync.showCode();
    await expect(
      phone.engine.request("sync.resetPassphrase", { next: "a new password" }),
    ).rejects.toMatchObject({ code: "INVALID", message: expect.stringContaining("ictures") });
    expect(await platform.sync.showCode()).toBe(code);
  });
});

describe("a key changed without internet", () => {
  it("is saved, and reaches the other device later", async () => {
    const { phone, laptop, line } = await cuttable();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    const sealed = async (device: typeof phone | typeof laptop) =>
      (await device.platform.db.query("main", "SELECT sealed FROM synced_secrets"))[0]?.sealed;
    const before = await sealed(laptop);
    line.isCut = true;
    await phone.engine.request("connections.save", {
      id: phone.connectionId,
      name: "Test service",
      protocol: "openai-completions",
      baseUrl: phone.ai.url,
      usesKey: true,
      key: "another-key",
    });
    line.isCut = false;
    await catchUp(phone.engine, laptop.engine);
    expect(await sealed(laptop)).toBe(await sealed(phone));
    expect(await sealed(laptop)).not.toBe(before);
  });
});

describe("a crash between taking a code and noting it", () => {
  type Step = "joinWrapped" | "commitRotation";
  /** The next call does its work, and then the app is gone. */
  function crashAfter(device: World["phone"] | World["laptop"], step: Step) {
    const sync = device.platform.sync as unknown as Record<
      Step,
      (...args: unknown[]) => Promise<unknown>
    >;
    const work = sync[step].bind(sync);
    sync[step] = async (...args) => {
      await work(...args);
      throw new Error("The app was closed");
    };
  }

  /** What storage holds once the device starts again and finds no file to join with. */
  async function afterRestart(world: World, device: World["phone"] | World["laptop"]) {
    const { storage, phone } = world;
    await device.platform.close();
    storage.files.delete("join");
    const again = await setup(device.dir, phone.ai, { syncStorage: storage });
    await again.engine.request("sync.now").catch(() => undefined);
    const file = storage.files.get("join");
    return { again, text: file ? new TextDecoder().decode(file) : "" };
  }

  it("never puts a locked code in storage openly while a password is added", async () => {
    const world = await two();
    const { phone } = world;
    await phone.engine.request("sync.removePassphrase");
    crashAfter(phone, "commitRotation");
    await expect(
      phone.engine.request("sync.resetPassphrase", { next: "brand new one" }),
    ).rejects.toThrow();
    const { again, text } = await afterRestart(world, phone);
    expect(text).not.toContain(await again.platform.sync.showCode());
  });

  it("keeps the keys that sync, and lets others join", async () => {
    const world = await two();
    const { phone } = world;
    await phone.engine.request("sync.setSecrets", { on: true });
    crashAfter(phone, "commitRotation");
    await expect(
      phone.engine.request("sync.resetPassphrase", { next: "brand new one" }),
    ).rejects.toThrow();
    const { again, text } = await afterRestart(world, phone);
    expect(text).not.toBe("");
    expect(await again.platform.db.query("main", "SELECT name FROM synced_secrets")).toHaveLength(
      1,
    );
    const tablet = await setup(undefined, phone.ai, { syncStorage: world.storage });
    await tablet.engine.request("sync.join", { name: "tablet", passphrase: "brand new one" });
    await tablet.engine.request("sync.now");
    expect(await tablet.platform.vault.hasSecret(phone.connectionId)).toBe(true);
  });

  it("never does while another device's password is taken over", async () => {
    const world = await two();
    const { phone, laptop } = world;
    await phone.engine.request("sync.removePassphrase");
    await laptop.engine.request("sync.now");
    await laptop.engine.request("sync.rejoin", {});
    await phone.engine.request("sync.resetPassphrase", { next: "brand new one" });
    await laptop.engine.request("sync.now");
    crashAfter(laptop, "joinWrapped");
    await expect(
      laptop.engine.request("sync.rejoin", { passphrase: "brand new one" }),
    ).rejects.toThrow();
    const { again, text } = await afterRestart(world, laptop);
    expect(text).not.toContain(await again.platform.sync.showCode());
  });
});

describe("a sync without a password", () => {
  it("takes a locked file from version 0.3 for another sync", async () => {
    const world = await two();
    const { storage, phone } = world;
    await phone.engine.request("sync.removePassphrase");
    const other = await two();
    const file = JSON.parse(new TextDecoder().decode(other.storage.files.get("join")));
    // Version 0.3 didn't say which sync its file belongs to.
    delete file.space;
    storage.files.set("join", new TextEncoder().encode(JSON.stringify(file)));
    expect(await phone.engine.request("sync.now")).toMatchObject({ reason: "moved" });
    await expect(phone.engine.request("sync.setSecrets", { on: true })).rejects.toMatchObject({
      code: "INVALID",
    });
  });
});

describe("a key changed while the others moved on", () => {
  it("reaches them after joining again", async () => {
    const { phone, laptop } = await two();
    await phone.engine.request("sync.setSecrets", { on: true });
    await catchUp(phone.engine, laptop.engine);
    await phone.engine.request("sync.resetPassphrase", { next: "brand new one" });
    await laptop.engine.request("sync.now");
    await laptop.engine.request("connections.save", {
      id: phone.connectionId,
      name: "Test service",
      protocol: "openai-completions",
      baseUrl: phone.ai.url,
      usesKey: true,
      key: "changed-key",
    });
    await laptop.engine.request("sync.rejoin", { passphrase: "brand new one" });
    await catchUp(laptop.engine, phone.engine);
    const row = "SELECT sealed FROM synced_secrets";
    const [here] = await laptop.platform.db.query("main", row);
    const [there] = await phone.platform.db.query("main", row);
    expect(there).toEqual(here);
    await phone.platform.sync.openSecret(
      "connection",
      phone.connectionId,
      "",
      String(there?.sealed),
    );
  });
});

describe("turning key sync on while the password is taken off", () => {
  it("ends with key sync off", async () => {
    const world = await two();
    const { phone } = world;
    const { vault } = phone.platform;
    const has = vault.hasSecret;
    let reached = () => {};
    let carryOn = () => {};
    const isReached = new Promise<void>((done) => {
      reached = done;
    });
    const mayCarryOn = new Promise<void>((done) => {
      carryOn = done;
    });
    vault.hasSecret = async (id) => {
      vault.hasSecret = has;
      reached();
      await mayCarryOn;
      return has.call(vault, id);
    };
    const turningOn = phone.engine.request("sync.setSecrets", { on: true });
    const refused = expect(turningOn).rejects.toMatchObject({ code: "INVALID" });
    await isReached;
    await phone.engine.request("sync.removePassphrase");
    carryOn();
    await refused;
    expect(await phone.engine.request("sync.secrets")).toBe(false);
    expect(await strangerGetsKey(world)).toBe(false);
  });
});

describe("a password typed for a file that turns out to have none", () => {
  it("joins nothing, so that nobody carries on without knowing", async () => {
    const world = await two();
    const { storage, phone, laptop } = world;
    await phone.engine.request("sync.removePassphrase");
    await laptop.engine.request("sync.now");
    const before = await laptop.platform.sync.space();
    await expect(
      laptop.engine.request("sync.rejoin", { passphrase: "typed for a lock" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    expect(await laptop.platform.sync.space()).toBe(before);

    const tablet = await setup(undefined, phone.ai, { syncStorage: storage });
    await expect(
      tablet.engine.request("sync.join", { name: "tablet", passphrase: "typed for a lock" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    expect(await tablet.platform.sync.status()).toBe("none");
  });
});

describe("turning key sync on while a new password is set", () => {
  const next = "brand new one";

  it("stays on when it lands between the new code and its note", async () => {
    const { phone } = await two();
    const { vault, sync } = phone.platform;
    const has = vault.hasSecret;
    let reached = () => {};
    let carryOn = () => {};
    const isReached = new Promise<void>((done) => {
      reached = done;
    });
    const mayCarryOn = new Promise<void>((done) => {
      carryOn = done;
    });
    vault.hasSecret = async (id) => {
      vault.hasSecret = has;
      reached();
      await mayCarryOn;
      return has.call(vault, id);
    };
    const turningOn = phone.engine.request("sync.setSecrets", { on: true });
    await isReached;
    const commit = sync.commitRotation;
    sync.commitRotation = async () => {
      await commit.call(sync);
      carryOn();
      await turningOn;
    };
    await phone.engine.request("sync.resetPassphrase", { next });
    expect(await phone.engine.request("sync.secrets")).toBe(true);
    const [row] = await phone.platform.db.query("main", "SELECT sealed FROM synced_secrets");
    await sync.openSecret("connection", phone.connectionId, "", String(row?.sealed));
  });

  it("still brings the key to the other device", async () => {
    const { phone, laptop } = await two();
    const { sync } = phone.platform;
    const commit = sync.commitRotation;
    sync.commitRotation = async () => {
      await phone.engine.request("sync.setSecrets", { on: true });
      await commit.call(sync);
    };
    await phone.engine.request("sync.resetPassphrase", { next });
    await laptop.engine.request("sync.now");
    await laptop.engine.request("sync.rejoin", { passphrase: next });
    await catchUp(phone.engine, laptop.engine);
    await expect.poll(() => laptop.platform.vault.hasSecret(phone.connectionId)).toBe(true);
  });
});
