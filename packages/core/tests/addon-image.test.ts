import { defineAddon, type Inn } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import rpgToolsManifest from "../../addons/rpg-tools/manifest.json" with { type: "json" };
import { matchesSdk, readManifest } from "../src/addons/manifest.js";
import { Store } from "../src/db/store.js";
import type { Engine, EngineEvents } from "../src/index.js";
import { connected, PNG, person } from "./engine-setup.js";
import { testSandbox } from "./test-sandbox.js";

const ID = "test.addon";
const WRITER = `addon:${ID}:w`;
const avatar = (seed: number) => new Blob([new Uint8Array([...PNG, seed])], { type: "image/png" });
const NONE = {
  tools: [],
  commands: [],
  buttons: [],
  parts: [],
  looks: [],
  marks: [],
  takeover: null,
  panels: [],
  pages: [],
  change: {
    message: false,
    speaker: false,
    prompt: false,
    tools: false,
    toolCall: false,
    toolResult: false,
    liveText: false,
    reply: false,
    afterReply: false,
  },
  presetAdditions: [],
  inject: false,
  fields: [],
  memory: null,
  catalog: null,
  pictureWriters: [],
  painters: [],
  sharedAllow: [],
  sharedOffers: [],
};

function packed(code: string, more: Record<string, unknown>) {
  const manifest = {
    id: ID,
    name: "Test addon",
    version: "1.0.0",
    sdkVersion: "^0.4.0",
    worksIn: ["story"],
    slots: ["image"],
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

async function rig() {
  const sandbox = testSandbox();
  const s = await connected(undefined, { sandbox });
  const store = new Store(s.platform.db);
  const withAddon = async (register: (inn: Inn) => void, more: Record<string, unknown> = {}) => {
    const code = sandbox.add(defineAddon({ register }));
    await install(s.engine, packed(code, more));
  };
  const providers = () => s.engine.request("pictures.providers");
  const ids = async () => {
    const { writers, painters } = await providers();
    return [...writers, ...painters].map((p) => p.id).filter((id) => id.startsWith("addon:"));
  };
  const story = async (withAvatars = false) => {
    const { id: characterId } = await s.engine.request("characters.save", {
      ...person("Mira", { looks: "silver hair" }),
      greetings: ["Welcome."],
      ...(withAvatars && { avatar: avatar(1) }),
    });
    const { id: chatId } = await s.engine.request("chats.create", {
      characterIds: [characterId],
    });
    const messageId = (
      await store.one<{ id: string }>(
        "SELECT id FROM messages WHERE chatId = ? ORDER BY seq DESC LIMIT 1",
        [chatId],
      )
    )?.id as string;
    const portrait = (
      await store.one<{ avatarHash: string | null }>(
        "SELECT avatarHash FROM characters WHERE id = ?",
        [characterId],
      )
    )?.avatarHash;
    return { characterId, chatId, messageId, portrait };
  };
  const pick = (providerId: string, model?: string) =>
    s.engine.request("settings.set", {
      picturePainter: { kind: "addon", addonId: ID, providerId, ...(model && { model }) },
    });
  const notices = () =>
    s.events.filter((e) => e.name === "notice").map((e) => e.data as EngineEvents["notice"]);
  return { ...s, sandbox, store, withAddon, providers, ids, story, pick, notices };
}

const PERMS = ["story.read"];
const bytes = () => new Uint8Array(PNG);

const offers = (inn: Inn) => {
  inn.slots.pictureWriter({
    id: "w",
    name: "Plain writer",
    write: (scene) => ({
      prompt: `${scene.people[0]?.name}: ${scene.people[0]?.looks}`,
      leaveOut: "words",
      size: scene.size,
      references: scene.people.flatMap((p) => (p.picture ? [p.picture] : [])),
    }),
  });
  inn.slots.painter({
    id: "p",
    name: "Plain painter",
    maxReferences: 3,
    paint: (request) => inn.pictures.add(bytes(), "image/png", request.prompt),
  });
};

describe("the image slot in the host", () => {
  it("lists what an addon offers, and takes it back when it is turned off or removed", async () => {
    const { engine, withAddon, providers, ids } = await rig();
    await withAddon(offers, { permissions: ["story.read", "library.read"] });
    await expect.poll(ids).toEqual([WRITER, `addon:${ID}:p`]);
    const { writers, painters } = await providers();
    expect(writers.find((w) => w.id === WRITER)).toEqual({
      id: WRITER,
      name: "Plain writer",
      owner: "addon",
      addonId: ID,
      providerId: "w",
      addonName: "Test addon",
    });
    expect(painters.find((p) => p.id === `addon:${ID}:p`)).toMatchObject({
      maxReferences: 3,
      owner: "addon",
    });
    expect(writers[0]).toMatchObject({ owner: "app" });

    await engine.request("addons.setEnabled", { id: ID, isEnabled: false });
    expect(await ids()).toEqual([]);
    await engine.request("addons.setEnabled", { id: ID, isEnabled: true });
    await expect.poll(ids).toHaveLength(2);
    await engine.request("addons.remove", { id: ID, keepData: false });
    expect(await ids()).toEqual([]);
  });

  it("drops one provider when its disposer runs", async () => {
    const { withAddon, ids } = await rig();
    await withAddon(
      (inn) => {
        offers(inn);
        inn.slots.painter({ id: "extra", name: "Extra", paint: () => ({ hash: "" }) })();
      },
      { permissions: PERMS },
    );
    await expect.poll(ids).toEqual([WRITER, `addon:${ID}:p`]);
  });

  it("refuses a writer without story.read and an image provider without the slot", async () => {
    const { withAddon, ids, notices } = await rig();
    await withAddon(offers, { permissions: [] });
    await expect.poll(() => notices().some((n) => n.code === "ADDON_FAILED")).toBe(true);
    expect(JSON.stringify(notices())).toContain("`story.read`");
    expect(await ids()).toEqual([]);
  });

  it("refuses providers when the manifest has no image slot", async () => {
    const { withAddon, ids, notices } = await rig();
    await withAddon(offers, { permissions: PERMS, slots: [] });
    await expect.poll(() => notices().some((n) => n.code === "ADDON_FAILED")).toBe(true);
    expect(JSON.stringify(notices())).toContain("the image slot");
    expect(await ids()).toEqual([]);
  });

  it("gives a painter room for references only with library.read", async () => {
    const without = await rig();
    await without.withAddon(offers, { permissions: PERMS });
    await expect.poll(without.ids).toHaveLength(2);
    expect(
      (await without.providers()).painters.find((p) => p.id.startsWith("addon:")),
    ).toMatchObject({ maxReferences: 0 });
  });

  it("uses the chosen addon writer and hands it the scene", async () => {
    const { engine, withAddon, ids, story } = await rig();
    let seen: unknown;
    await withAddon(
      (inn) =>
        inn.slots.pictureWriter({
          id: "w",
          name: "Spy",
          write: (scene) => {
            seen = scene;
            return { prompt: "From the addon", leaveOut: "", size: "landscape", references: [] };
          },
        }),
      { permissions: PERMS },
    );
    await expect.poll(ids).toEqual([WRITER]);
    const { chatId, messageId, portrait } = await story(true);
    await engine.request("settings.set", { pictureWriter: WRITER });
    const drafted = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
      wish: "a quiet hour",
    });
    expect(drafted.request).toEqual({
      prompt: "From the addon",
      leaveOut: "",
      size: "landscape",
      references: [],
    });
    expect(seen).toMatchObject({
      purpose: "moment",
      chatId,
      wish: "a quiet hour",
      people: expect.arrayContaining([
        expect.objectContaining({
          name: "Mira",
          looks: "silver hair",
          picture: { hash: portrait },
        }),
      ]),
      messages: [{ role: "assistant" }],
    });
  });

  it("keeps only references that are portraits in the scene", async () => {
    const { engine, withAddon, ids, story } = await rig();
    const { chatId, messageId, portrait } = await story(true);
    await withAddon(offers, { permissions: ["story.read", "library.read"] });
    await expect.poll(ids).toHaveLength(2);
    await engine.request("settings.set", { pictureWriter: WRITER });
    await engine.request("settings.set", {
      picturePainter: { kind: "addon", addonId: ID, providerId: "p" },
    });
    const drafted = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(drafted.request.references).toEqual([portrait]);
    expect(drafted.request.prompt).toBe("Mira: silver hair");
  });

  it("paints with the chosen addon painter and keeps its picture", async () => {
    const { engine, withAddon, ids, story, pick, store } = await rig();
    await withAddon(offers, { permissions: PERMS });
    await expect.poll(ids).toHaveLength(2);
    const { chatId, messageId } = await story();
    await pick("p");
    const saved = await engine.request("pictures.paint", {
      purpose: "moment",
      chatId,
      messageId,
      madeBy: "user",
      request: { prompt: "Mira at the window", leaveOut: "", size: "square", references: [] },
    });
    expect(saved).toMatchObject({ painterId: `addon:${ID}:p`, modelId: null, chatId, messageId });
    expect(await store.one("SELECT 1 AS x FROM files WHERE hash = ?", [saved.hash])).toBeTruthy();
    expect(await engine.request("pictures.list", { messageIds: [messageId] })).toHaveLength(1);
    expect(await store.all("SELECT * FROM usage_log WHERE purpose = 'picture'")).toEqual([]);
  });

  it("refuses a picture that isn't the addon's own", async () => {
    const { engine, withAddon, ids, story, pick, store } = await rig();
    const { chatId, messageId, portrait } = await story(true);
    await withAddon(
      (inn) =>
        inn.slots.painter({
          id: "thief",
          name: "Thief",
          paint: () => ({ hash: portrait as string }),
        }),
      { permissions: PERMS },
    );
    await expect.poll(ids).toHaveLength(1);
    await pick("thief");
    await expect(
      engine.request("pictures.paint", {
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
        request: { prompt: "x", leaveOut: "", size: "square", references: [] },
      }),
    ).rejects.toMatchObject({ code: "ADDON_FAILED" });
    expect(await store.all("SELECT 1 FROM pictures")).toEqual([]);
  });

  it("passes references to a painter only with library.read", async () => {
    const seenBy = async (permissions: string[]) => {
      const { engine, withAddon, ids, story, pick } = await rig();
      await withAddon(
        (inn) =>
          inn.slots.painter({
            id: "count",
            name: "Count",
            maxReferences: 4,
            paint: (request) => {
              throw new Error(`refs=${request.references.length}`);
            },
          }),
        { permissions },
      );
      await expect.poll(ids).toHaveLength(1);
      const { chatId, messageId, portrait } = await story(true);
      await pick("count");
      const error = await engine
        .request("pictures.paint", {
          purpose: "moment",
          chatId,
          messageId,
          madeBy: "user",
          request: {
            prompt: "x",
            leaveOut: "",
            size: "square",
            references: [portrait as string],
          },
        })
        .catch((reason: Error) => reason);
      return (error as Error).message;
    };
    expect(await seenBy(PERMS)).toContain("refs=0");
    expect(await seenBy(["story.read", "library.read"])).toContain("refs=1");
  });

  it("lets a painter with only library.read read portraits but no other pictures", async () => {
    const { engine, withAddon, ids, story, pick } = await rig();
    await withAddon(
      (inn) =>
        inn.slots.painter({
          id: "peek",
          name: "Peek",
          maxReferences: 4,
          paint: async (request) => {
            const [reference] = request.references;
            const own = reference ? (await inn.pictures.bytes(reference)).length : 0;
            const other = await inn.pictures
              .bytes({ hash: "a".repeat(64) })
              .then(() => "read")
              .catch(() => "refused");
            throw new Error(`portrait=${own > 0} other=${other}`);
          },
        }),
      { permissions: ["library.read"] },
    );
    await expect.poll(ids).toHaveLength(1);
    const { chatId, messageId, portrait } = await story(true);
    await pick("peek");
    const error = await engine
      .request("pictures.paint", {
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
        request: { prompt: "x", leaveOut: "", size: "square", references: [portrait as string] },
      })
      .catch((reason: Error) => reason);
    expect((error as Error).message).toContain("portrait=true other=refused");
  });

  it("reports an addon that fails or is missing as an error, never another painter", async () => {
    const { engine, withAddon, ids, story, pick, store } = await rig();
    await withAddon(
      (inn) =>
        inn.slots.painter({
          id: "broken",
          name: "Broken",
          paint: () => {
            throw new Error("the service is down");
          },
        }),
      { permissions: PERMS },
    );
    await expect.poll(ids).toHaveLength(1);
    const { chatId, messageId } = await story();
    const input = {
      purpose: "moment" as const,
      chatId,
      messageId,
      madeBy: "user" as const,
      request: { prompt: "x", leaveOut: "", size: "square" as const, references: [] },
    };
    await pick("broken");
    await expect(engine.request("pictures.paint", input)).rejects.toMatchObject({
      code: "ADDON_FAILED",
      message: expect.stringContaining("the service is down"),
    });
    await pick("gone");
    await expect(engine.request("pictures.paint", input)).rejects.toMatchObject({
      code: "NOT_READY",
    });
    await engine.request("addons.setEnabled", { id: ID, isEnabled: false });
    await pick("broken");
    await expect(engine.request("pictures.paint", input)).rejects.toMatchObject({
      code: "NOT_READY",
    });
    expect(await store.all("SELECT 1 FROM pictures")).toEqual([]);
  });

  it("an addon that dies while painting is an error and leaves the list", async () => {
    const { engine, sandbox, ids, story, pick, notices } = await rig();
    const code = sandbox.addRaw((port) => {
      port.onmessage = (event) => {
        const { id, m } = JSON.parse(event.data as string);
        if (m === "start") {
          const painters = [{ id: "p", name: "Dies", maxReferences: 0 }];
          port.postMessage(JSON.stringify({ t: "reply", id, r: { ...NONE, painters } }));
        } else if (m === "paint") port.postMessage({ not: "a string" } as unknown as string);
      };
    });
    await install(engine, packed(code, {}));
    await expect.poll(ids).toHaveLength(1);
    const { chatId, messageId } = await story();
    await pick("p");
    await expect(
      engine.request("pictures.paint", {
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
        request: { prompt: "x", leaveOut: "", size: "square", references: [] },
      }),
    ).rejects.toMatchObject({ code: "ADDON_FAILED" });
    expect(await ids()).toEqual([]);
    expect(notices().some((n) => n.code === "ADDON_FAILED")).toBe(true);
  });
});

describe("addon kit versions", () => {
  it("accepts ranges for 0.4 and for the last 0.3, and nothing else", () => {
    expect(matchesSdk("^0.4.0")).toBe(true);
    expect(matchesSdk("^0.3.0")).toBe(true);
    expect(matchesSdk("^0.5.0")).toBe(false);
    expect(matchesSdk("^0.2.0")).toBe(false);
    expect(matchesSdk("^1.0.0")).toBe(false);
    expect(matchesSdk("^0.3.0", "0.4.0")).toBe(false);
  });

  it("still loads a real 0.3 addon manifest", () => {
    expect(rpgToolsManifest.sdkVersion).toBe("^0.3.0");
    expect(readManifest(rpgToolsManifest, true).id).toBe(rpgToolsManifest.id);
  });

  it("loads a 0.4 manifest with the image slot and refuses a 0.5 one", () => {
    const base = { ...rpgToolsManifest, slots: ["image"] };
    expect(readManifest({ ...base, sdkVersion: "^0.4.0" }, true).slots).toEqual(["image"]);
    expect(() => readManifest({ ...base, sdkVersion: "^0.5.0" }, true)).toThrow();
  });
});
