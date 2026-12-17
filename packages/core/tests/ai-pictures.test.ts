import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { PlatformBridge, StreamFetchRequest } from "@thelazyinn/platform";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { createEngine, type Engine, type EngineEvents } from "../src/index.js";
import { ended, PNG, person } from "./engine-setup.js";
import { fakeAi } from "./fake-ai.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const B64 = PNG.toString("base64");
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const WRITTEN = JSON.stringify({ prompt: "Mira by the window", leaveOut: "", people: ["Mira"] });
const TOOL = { tool: { name: "make_picture", args: { what: "Mira at the window" } } };

async function rig() {
  const ai = await fakeAi();
  cleanups.push(() => ai.close());
  const real = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-ai-pictures-")));
  cleanups.push(() => real.close());
  const canned: Response[] = [];
  const platform: PlatformBridge = {
    ...real,
    streamFetch: async (request: StreamFetchRequest) => {
      if (request.url.startsWith(ai.url)) return real.streamFetch(request);
      const next = canned.shift();
      if (!next) throw new Error(`no canned reply for ${request.url}`);
      return next;
    },
  };
  const engine = createEngine({
    platform,
    appVersion: "test",
    pictures: { prepare: async (picture) => picture },
  });
  expect((await engine.request("app.start")).status).toBe("ready");
  const store = new Store(platform.db);
  const { id: textId } = await engine.request("connections.save", {
    name: "Writer",
    protocol: "openai-completions",
    baseUrl: ai.url,
    usesKey: false,
  });
  await engine.request("settings.set", {
    mainModel: { connectionId: textId, modelId: "test-model" },
    autoTitles: false,
  });
  const { id: paintId } = await engine.request("connections.save", {
    name: "Painter",
    protocol: "openai-completions",
    baseUrl: "https://api.openai.com/v1",
    usesKey: true,
    key: "painter-key",
  });
  const choosePainter = () =>
    engine.request("settings.set", {
      picturePainter: { kind: "builtin", connectionId: paintId, modelId: "gpt-image-1" },
    });
  const { id: characterId } = await engine.request("characters.save", {
    ...person("Mira"),
    greetings: ["Welcome."],
  });
  const { id: chatId } = await engine.request("chats.create", { characterIds: [characterId] });
  return { ai, engine, store, canned, chatId, choosePainter };
}

const pictureEnds = (engine: Engine, chatId: string) =>
  new Promise<EngineEvents["picture.stage"]>((resolve) => {
    let isPainting = false;
    const off = engine.on("picture.stage", (event) => {
      if (event.chatId !== chatId) return;
      if (event.stage === "painting") isPainting = true;
      if (event.stage !== "failed" && !(event.stage === "done" && isPainting)) return;
      off();
      resolve(event);
    });
  });

const send = async (engine: Engine, chatId: string) => {
  const done = ended(engine, chatId);
  await engine.request("turn.send", { chatId, text: "Hello" });
  return done;
};

describe("the story AI making a picture", () => {
  it("round-trips the switch, off by default", async () => {
    const { engine, chatId } = await rig();
    expect((await engine.request("chats.open", { id: chatId })).aiPictures).toBe(false);
    await engine.request("chats.update", { id: chatId, aiPictures: true });
    expect((await engine.request("chats.open", { id: chatId })).aiPictures).toBe(true);
    await engine.request("chats.update", { id: chatId, aiPictures: false });
    expect((await engine.request("chats.open", { id: chatId })).aiPictures).toBe(false);
  });

  it("offers the tool only when the switch is on and a painter is set", async () => {
    const { ai, engine, chatId, choosePainter } = await rig();
    const offered = () => (ai.requests.at(-1)?.body.tools ?? []).map((tool) => tool.function.name);
    await send(engine, chatId);
    expect(offered()).not.toContain("make_picture");
    await engine.request("chats.update", { id: chatId, aiPictures: true });
    await send(engine, chatId);
    expect(offered()).not.toContain("make_picture");
    await choosePainter();
    await send(engine, chatId);
    expect(offered()).toContain("make_picture");
    await engine.request("chats.update", { id: chatId, aiPictures: false });
    await send(engine, chatId);
    expect(offered()).not.toContain("make_picture");
  });

  it("makes a picture for the saved reply, and refuses a second one in the same reply", async () => {
    const { ai, engine, store, canned, chatId, choosePainter } = await rig();
    await choosePainter();
    await engine.request("chats.update", { id: chatId, aiPictures: true });
    ai.next(TOOL, TOOL, ["The window glows."], [WRITTEN]);
    canned.push(reply({ data: [{ b64_json: B64 }] }));
    const made = pictureEnds(engine, chatId);
    expect(await send(engine, chatId)).toMatchObject({ status: "complete" });
    expect(await made).toMatchObject({ stage: "done" });
    const { messages } = await engine.request("chats.open", { id: chatId });
    const replyMessage = messages.at(-1);
    const calls = (replyMessage?.parts ?? []).flatMap((p) => (p.type === "tool_call" ? [p] : []));
    expect(calls.map((c) => [c.tool, c.addonId, c.status])).toEqual([
      ["make_picture", "app", "done"],
      ["make_picture", "app", "failed"],
    ]);
    const rows = await store.all(
      "SELECT chatId, messageId, kind, madeBy FROM pictures WHERE chatId = ?",
      [chatId],
    );
    expect(rows).toEqual([{ chatId, messageId: replyMessage?.id, kind: "moment", madeBy: "ai" }]);
  });

  it("does not fail the turn when the painter fails, and tells the user", async () => {
    const { ai, engine, store, canned, chatId, choosePainter } = await rig();
    await choosePainter();
    await engine.request("chats.update", { id: chatId, aiPictures: true });
    ai.next(TOOL, ["The window glows."], [WRITTEN]);
    canned.push(reply({ error: { message: "no credit" } }, 402));
    const notices: EngineEvents["notice"][] = [];
    engine.on("notice", (notice) => notices.push(notice));
    const made = pictureEnds(engine, chatId);
    expect(await send(engine, chatId)).toMatchObject({ status: "complete" });
    expect(await made).toMatchObject({ stage: "failed" });
    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages.at(-1)).toMatchObject({ status: "complete" });
    expect(notices).toEqual([expect.objectContaining({ chatId, code: "PICTURE_FAILED" })]);
    expect(await store.all("SELECT id FROM pictures")).toEqual([]);
  });

  it("makes nothing when the reply is stopped", async () => {
    const { ai, engine, store, chatId, choosePainter } = await rig();
    await choosePainter();
    await engine.request("chats.update", { id: chatId, aiPictures: true });
    ai.next(TOOL, { text: ["Once upon"], hold: true });
    const stages: string[] = [];
    engine.on("picture.stage", (event) => stages.push(event.stage));
    const done = ended(engine, chatId);
    const second = ai.nextRequest();
    await engine.request("turn.send", { chatId, text: "Hello" });
    await second;
    const third = ai.nextRequest();
    await third;
    await engine.request("turn.stop", { chatId });
    expect(await done).toMatchObject({ status: "stopped" });
    expect(stages).toEqual([]);
    expect(await store.all("SELECT id FROM pictures")).toEqual([]);
  });
});
