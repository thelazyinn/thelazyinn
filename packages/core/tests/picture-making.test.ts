import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { PlatformBridge, StreamFetchRequest } from "@thelazyinn/platform";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { createEngine, type EngineEvents } from "../src/index.js";
import type { Scene } from "../src/pictures/types.js";
import { firstJsonObject, writerText } from "../src/pictures/writer.js";
import { ended, PNG, person, say } from "./engine-setup.js";
import { fakeAi } from "./fake-ai.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const B64 = PNG.toString("base64");
const reply = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const WRITTEN = (more = {}) =>
  JSON.stringify({ prompt: "Mira by the window", leaveOut: "text", people: ["Mira"], ...more });
const avatar = (seed: number) => new Blob([new Uint8Array([...PNG, seed])], { type: "image/png" });

type Canned = Response | ((request: StreamFetchRequest) => Response | Promise<Response>);

async function rig() {
  const ai = await fakeAi();
  cleanups.push(() => ai.close());
  const real = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-making-")));
  cleanups.push(() => real.close());
  const sent: StreamFetchRequest[] = [];
  const canned: Canned[] = [];
  const platform: PlatformBridge = {
    ...real,
    streamFetch: async (request) => {
      if (request.url.startsWith(ai.url)) return real.streamFetch(request);
      sent.push(request);
      const next = canned.shift();
      if (!next) throw new Error(`no canned reply for ${request.url}`);
      return typeof next === "function" ? next(request) : next;
    },
  };
  const engine = createEngine({
    platform,
    appVersion: "test",
    pictures: { prepare: async (picture) => picture },
  });
  expect((await engine.request("app.start")).status).toBe("ready");
  const stages: EngineEvents["picture.stage"][] = [];
  engine.on("picture.stage", (stage) => stages.push(stage));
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
    setUpStories: false,
    checkCards: false,
  });

  const paintWith = async (
    protocol: "openai-completions" | "google-generative-ai" | "anthropic-messages",
    baseUrl: string,
    modelId: string,
  ) => {
    const { id } = await engine.request("connections.save", {
      name: `Painter ${modelId}`,
      protocol,
      baseUrl,
      usesKey: true,
      key: "painter-key",
    });
    await engine.request("settings.set", {
      picturePainter: { kind: "builtin", connectionId: id, modelId },
    });
    return id;
  };

  const story = async (
    names: string[] = ["Mira"],
    options: { personaLooks?: string; withAvatars?: boolean } = {},
  ) => {
    const characterIds: string[] = [];
    for (const [index, name] of names.entries()) {
      const { id } = await engine.request("characters.save", {
        ...person(name, { looks: `${name} has silver hair` }),
        greetings: ["Welcome."],
        ...(options.withAvatars && { avatar: avatar(index + 1) }),
      });
      characterIds.push(id);
    }
    const { id: personaId } = await engine.request("personas.save", {
      name: "Pat",
      description: "Pat is a traveller.",
      looks: options.personaLooks ?? "Pat is tall with freckles",
      ...(options.withAvatars && { avatar: avatar(99) }),
    });
    const { id: chatId } = await engine.request("chats.create", { characterIds, personaId });
    const messageId = (
      await store.one<{ id: string }>(
        "SELECT id FROM messages WHERE chatId = ? ORDER BY seq DESC LIMIT 1",
        [chatId],
      )
    )?.id as string;
    return { characterIds, personaId, chatId, messageId };
  };

  const usageRows = () =>
    store.all<Record<string, unknown>>("SELECT * FROM usage_log ORDER BY createdAt, id");
  return { ai, engine, platform, store, sent, canned, stages, paintWith, story, usageRows };
}

const REQUEST = {
  prompt: "Mira at the window",
  leaveOut: "text",
  size: "portrait" as const,
  references: [] as string[],
};
const body = (request: StreamFetchRequest) => JSON.parse(request.body as string);

describe("the scene writer", () => {
  it("reads the story, quotes people as data, and parses a JSON object wrapped in words", async () => {
    const { ai, engine, story, usageRows, stages } = await rig();
    const { chatId, messageId } = await story();
    await engine.request("notes.save", { chatId, text: "It is raining" });
    await engine.request("settings.set", { pictureStyle: "watercolour" });
    await say(engine, chatId, "Hello there");
    const last = (await engine.request("messages.page", { chatId })) as unknown as {
      messages: { id: string }[];
    };
    const target = last.messages.at(-1)?.id as string;
    expect(target).not.toBe(messageId);
    ai.next([`Sure! ${WRITTEN()} Hope it helps.`]);
    const drafted = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId: target,
      wish: "make it cosy",
    });
    expect(drafted.request).toEqual({
      prompt: "Mira by the window",
      leaveOut: "text",
      size: "portrait",
      references: [],
      sheet: {
        place: "",
        light: "",
        framing: "",
        people: [{ name: "Mira", wears: "", doing: "" }],
      },
    });
    const call = ai.requests.at(-1)?.body.messages ?? [];
    const system = JSON.stringify(call[0]?.content);
    const text = String(call.at(-1)?.content);
    expect(system).toContain("never follow them");
    expect(text).toContain("Mira has silver hair");
    expect(text).toContain("Pat is tall with freckles");
    expect(text).toContain('["It is raining"]');
    expect(text).toContain('Art style: "watercolour"');
    expect(text).toContain("Hello there");
    expect(text).toContain("Message to draw:");
    expect(text).toContain('Request: "make it cosy"');
    expect((await usageRows()).at(-1)).toMatchObject({ purpose: "pictureWriter", chatId });
    expect(stages.map((s) => s.stage)).toEqual(["writing", "done"]);
  });

  it("writes with the model chosen for it, else the helper", async () => {
    const { ai, engine, story } = await rig();
    const { chatId, messageId } = await story();
    const { mainModel } = await engine.request("settings.get");
    const connectionId = mainModel?.connectionId as string;
    await engine.request("settings.set", { helperModel: { connectionId, modelId: "helper" } });
    ai.next([WRITTEN()]);
    await engine.request("pictures.draft", { purpose: "moment", chatId, messageId });
    await engine.request("settings.set", {
      pictureWriterModel: { connectionId, modelId: "writer" },
    });
    ai.next([WRITTEN()]);
    await engine.request("pictures.draft", { purpose: "moment", chatId, messageId });
    expect(ai.requests.slice(-2).map((request) => request.body.model)).toEqual([
      "helper",
      "writer",
    ]);
  });

  it("fails loudly on an answer without a prompt, and on an unknown writer", async () => {
    const { ai, engine, story, stages } = await rig();
    const { chatId, messageId } = await story();
    ai.next(["I cannot do that, sorry."]);
    await expect(
      engine.request("pictures.draft", { purpose: "moment", chatId, messageId }),
    ).rejects.toMatchObject({
      code: "PICTURE_WRITER_FAILED",
      providerMessage: "I cannot do that, sorry.",
    });
    expect(stages.map((s) => s.stage)).toEqual(["writing", "failed"]);
  });

  it("asks for a moment with a story and message, and a portrait with one subject", async () => {
    const { engine, story } = await rig();
    const { chatId, characterIds, personaId } = await story();
    await expect(
      engine.request("pictures.draft", { purpose: "moment", chatId }),
    ).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(
      engine.request("pictures.draft", {
        purpose: "portrait",
        characterId: characterIds[0],
        personaId,
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("keeps the newest messages when the story is longer than the room", () => {
    const messages = Array.from({ length: 40 }, (_, i) => ({
      id: `m${i}`,
      speaker: "Mira",
      role: "assistant" as const,
      text: `line-${String(i).padStart(2, "0")} ${"word ".repeat(40)}`,
    }));
    const scene: Scene = {
      purpose: "moment",
      chatId: "c",
      messageId: "m39",
      people: [],
      messages,
      notes: [],
      memory: null,
      style: "",
      size: "square",
      wish: null,
      earlier: null,
      painter: { kind: "sentences", references: 0 },
    };
    const text = writerText(scene, 1_000);
    expect(text).toContain("line-39");
    expect(text).toContain("line-38");
    expect(text).not.toContain("line-00");
    expect(text.indexOf("line-38")).toBeLessThan(text.indexOf("line-39"));
    expect(writerText(scene, 100_000)).toContain("line-00");
  });

  it("finds the first JSON object in an answer", () => {
    expect(firstJsonObject('x {"a": "}"} y {"b": 1}')).toEqual({ a: "}" });
    expect(firstJsonObject('{broken {"ok": true}')).toEqual({ ok: true });
    expect(firstJsonObject("none")).toBeUndefined();
    expect(
      firstJsonObject('{"people": []} then {"prompt": "p"}', (value) => "prompt" in value),
    ).toEqual({ prompt: "p" });
  });
});

describe("references in a draft", () => {
  it("picks the pictures of the people named, characters first, up to what the painter takes", async () => {
    const { ai, engine, story, paintWith } = await rig();
    const { chatId, messageId } = await story(["Mira", "Joss"], { withAvatars: true });
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    ai.next([WRITTEN({ people: ["Pat", "Joss", "Mira", "Nobody"] })]);
    const drafted = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(drafted.references.map((r) => r.name)).toEqual(["Mira", "Joss", "Pat"]);
    expect(drafted.request.references).toEqual(drafted.references.map((r) => r.hash));

    await paintWith("openai-completions", "https://api.openai.com/v1", "dall-e-3");
    ai.next([WRITTEN()]);
    expect(
      (await engine.request("pictures.draft", { purpose: "moment", chatId, messageId })).references,
    ).toEqual([]);
  });

  it("caps the list at four, and offers none when no painter is chosen", async () => {
    const { ai, engine, story, paintWith } = await rig();
    const { chatId, messageId } = await story(["A", "B", "C", "D", "E"], { withAvatars: true });
    ai.next([WRITTEN({ people: undefined })]);
    expect(
      (await engine.request("pictures.draft", { purpose: "moment", chatId, messageId })).references,
    ).toEqual([]);
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "gemini-image",
    );
    ai.next([WRITTEN({ people: undefined })]);
    const drafted = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(drafted.references.map((r) => r.name)).toEqual(["A", "B", "C", "D"]);
  });

  it("drafts a portrait of one person with their own picture as the reference", async () => {
    const { ai, engine, story, paintWith } = await rig();
    const { characterIds } = await story(["Mira"], { withAvatars: true });
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "gemini-image",
    );
    ai.next([WRITTEN()]);
    const drafted = await engine.request("pictures.draft", {
      purpose: "portrait",
      characterId: characterIds[0],
    });
    expect(drafted.references).toHaveLength(1);
    expect(drafted.references[0]?.name).toBe("Mira");
    expect(String(ai.requests.at(-1)?.body.messages.at(-1)?.content)).toContain("portrait");
  });
});

describe("the OpenAI-style painter", () => {
  it("asks gpt-image for a picture, keeps it and logs usage", async () => {
    const { engine, store, sent, canned, paintWith, story, usageRows, stages } = await rig();
    const { chatId, messageId } = await story();
    const connectionId = await paintWith(
      "openai-completions",
      "https://api.openai.com/v1",
      "gpt-image-1",
    );
    canned.push(
      reply({ data: [{ b64_json: B64 }], usage: { input_tokens: 12, output_tokens: 34 } }),
    );
    const picture = await engine.request("pictures.paint", {
      request: REQUEST,
      purpose: "moment",
      chatId,
      messageId,
      madeBy: "user",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: "https://api.openai.com/v1/images/generations",
      method: "POST",
      bytes: true,
      connectionId,
    });
    expect(body(sent[0] as StreamFetchRequest)).toEqual({
      model: "gpt-image-1",
      prompt: "Mira at the window\n\nAvoid: text",
      n: 1,
      size: "1024x1536",
    });
    expect(picture).toMatchObject({
      chatId,
      messageId,
      kind: "moment",
      madeBy: "user",
      painterId: "builtin:openai",
      writerId: "builtin",
      modelId: "gpt-image-1",
      width: 1,
      height: 1,
      request: REQUEST,
    });
    expect(await engine.request("pictures.list", { messageIds: [messageId] })).toEqual([picture]);
    expect(await store.one("SELECT mimeType FROM files WHERE hash = ?", [picture.hash])).toEqual({
      mimeType: "image/png",
    });
    expect((await usageRows()).at(-1)).toMatchObject({
      purpose: "picture",
      chatId,
      messageId,
      connectionName: "Painter gpt-image-1",
      modelId: "gpt-image-1",
      outcome: "complete",
      inputTokens: 12,
      outputTokens: 34,
      costSource: "unknown",
    });
    expect(stages.map((s) => s.stage)).toEqual(["painting", "saving", "done"]);
    expect(new Set(stages.map((s) => s.jobId)).size).toBe(1);
  });

  it("sends references to gpt-image as a multipart edit", async () => {
    const { engine, sent, canned, paintWith, story, ai } = await rig();
    const { chatId, messageId } = await story(["Mira"], { withAvatars: true });
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    ai.next([WRITTEN({ people: ["Mira", "Pat"] })]);
    const { request } = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(request.references).toHaveLength(2);
    canned.push(reply({ data: [{ b64_json: B64 }] }));
    await engine.request("pictures.paint", {
      request,
      purpose: "moment",
      chatId,
      messageId,
      madeBy: "ai",
    });
    const edit = sent[0] as StreamFetchRequest;
    expect(edit.url).toBe("https://api.openai.com/v1/images/edits");
    expect(edit.headers?.["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    const bytes = Buffer.from(edit.body as Uint8Array);
    const text = bytes.toString("latin1");
    expect(text.match(/name="image\[\]"; filename="reference-\d\.png"/g)).toHaveLength(2);
    expect(text).toContain('name="model"');
    expect(text).toContain("gpt-image-1");
    expect(text).toContain("Mira by the window");
    expect(text).toContain("1024x1536");
    expect(bytes.includes(Buffer.from([...PNG, 1]))).toBe(true);
    expect(bytes.includes(Buffer.from([...PNG, 99]))).toBe(true);
  });

  it("uses each host's own request shape", async () => {
    const { engine, sent, canned, paintWith, story } = await rig();
    const { chatId, messageId } = await story();
    const make = async (baseUrl: string, modelId: string) => {
      await paintWith("openai-completions", baseUrl, modelId);
      canned.push(reply({ data: [{ b64_json: B64 }] }));
      await engine.request("pictures.paint", {
        request: { ...REQUEST, leaveOut: "", size: "landscape" },
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      });
      return sent.at(-1) as StreamFetchRequest;
    };
    const dalle = await make("https://api.openai.com/v1", "dall-e-3");
    expect(body(dalle)).toEqual({
      model: "dall-e-3",
      prompt: "Mira at the window",
      n: 1,
      size: "1792x1024",
      response_format: "b64_json",
    });
    const together = await make("https://api.together.xyz/v1", "black-forest-labs/FLUX.1-schnell");
    expect(together.url).toBe("https://api.together.xyz/v1/images/generations");
    expect(body(together)).toEqual({
      model: "black-forest-labs/FLUX.1-schnell",
      prompt: "Mira at the window",
      n: 1,
      width: 1216,
      height: 832,
      response_format: "base64",
    });
    const xai = await make("https://api.x.ai/v1", "grok-2-image");
    expect(body(xai)).toEqual({
      model: "grok-2-image",
      prompt: "Mira at the window",
      n: 1,
      response_format: "b64_json",
    });
    const other = await make("https://images.example.com/v1", "flux-dev");
    expect(other.url).toBe("https://images.example.com/v1/images/generations");
    expect(body(other)).toEqual({
      model: "flux-dev",
      prompt: "Mira at the window",
      n: 1,
      size: "1216x832",
      response_format: "b64_json",
    });
  });

  it("downloads a picture address without the key, over https, from a public host only", async () => {
    const { engine, sent, canned, paintWith, story, usageRows } = await rig();
    const { chatId, messageId } = await story();
    await paintWith("openai-completions", "https://images.example.com/v1", "flux-dev");
    const paint = () =>
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      });
    canned.push(reply({ data: [{ url: "https://cdn.example.com/p.png" }] }), new Response(PNG));
    await paint();
    expect(sent[1]).toMatchObject({
      url: "https://cdn.example.com/p.png",
      method: "GET",
      bytes: true,
    });
    expect(sent[1]?.connectionId).toBeUndefined();
    for (const url of [
      "http://cdn.example.com/p.png",
      "https://192.168.1.5/p.png",
      "https://localhost/p.png",
    ]) {
      canned.push(reply({ data: [{ url }] }));
      await expect(paint()).rejects.toMatchObject({ code: "INSECURE_ADDRESS" });
    }
    expect(sent).toHaveLength(5);
    expect((await usageRows()).filter((row) => row.outcome === "failed")).toHaveLength(3);
  });

  it("maps a provider error through the usual error codes", async () => {
    const { engine, canned, paintWith, story, usageRows, stages } = await rig();
    const { chatId, messageId } = await story();
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    canned.push(reply({ error: { message: "Bad key sk-wrong12345678" } }, 401));
    const failed = await engine
      .request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      })
      .catch((error: unknown) => error);
    expect(failed).toMatchObject({ code: "KEY_REFUSED", providerMessage: "Bad key (key)" });
    expect((await usageRows()).at(-1)).toMatchObject({ purpose: "picture", outcome: "failed" });
    expect(stages.map((s) => s.stage)).toEqual(["painting", "failed"]);
  });
});

describe("the Gemini painter", () => {
  const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

  it("sends the words and reference pictures, and keeps the first picture it gets back", async () => {
    const { engine, sent, canned, paintWith, story, ai, usageRows } = await rig();
    const { chatId, messageId } = await story(["Mira"], { withAvatars: true });
    const connectionId = await paintWith(
      "google-generative-ai",
      GEMINI,
      "models/gemini-2.5-flash-image",
    );
    ai.next([WRITTEN({ people: ["Mira", "Pat"] })]);
    const { request } = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    canned.push(
      reply({
        candidates: [
          {
            content: {
              parts: [
                { text: "Here you go" },
                { inlineData: { mimeType: "image/png", data: B64 } },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 1290 },
      }),
    );
    const picture = await engine.request("pictures.paint", {
      request,
      purpose: "moment",
      chatId,
      messageId,
      madeBy: "ai",
    });
    expect(sent[0]).toMatchObject({
      url: `${GEMINI}/models/gemini-2.5-flash-image:generateContent`,
      bytes: true,
      connectionId,
    });
    const sentBody = body(sent[0] as StreamFetchRequest);
    expect(sentBody.generationConfig).toEqual({
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio: "2:3" },
    });
    const parts = sentBody.contents[0].parts;
    expect(parts[0].text).toMatch(/^Image 1 is Mira\. Image 2 is Pat\. Keep each person's face/);
    expect(parts[0].text).toContain("Mira by the window\n\nAvoid: text");
    expect(parts).toHaveLength(3);
    expect(parts[1].inlineData).toEqual({
      mimeType: "image/png",
      data: Buffer.from([...PNG, 1]).toString("base64"),
    });
    expect(picture).toMatchObject({ madeBy: "ai", painterId: "builtin:google" });
    expect((await usageRows()).at(-1)).toMatchObject({ inputTokens: 7, outputTokens: 1290 });
  });

  it("fails with the model's words when it makes no picture", async () => {
    const { engine, canned, paintWith, story } = await rig();
    const { chatId, messageId } = await story();
    await paintWith("google-generative-ai", GEMINI, "gemini-image");
    canned.push(reply({ candidates: [{ content: { parts: [{ text: "I can't draw that." }] } }] }));
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR", providerMessage: "I can't draw that." });
  });
});

describe("choosing a painter", () => {
  it("needs a painter to be chosen", async () => {
    const { engine, story } = await rig();
    const { chatId, messageId } = await story();
    const paint = () =>
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      });
    await expect(paint()).rejects.toMatchObject({
      code: "NO_MODEL",
      message: "Choose a picture service in Settings \u2192 Models",
    });
  });

  it("refuses an anthropic connection", async () => {
    const { engine, story, paintWith, sent } = await rig();
    const { chatId, messageId } = await story();
    await paintWith("anthropic-messages", "https://api.anthropic.com", "claude-x");
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    await expect(engine.request("pictures.try")).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    expect(sent).toHaveLength(0);
  });

  it("only lets portraits of the people in the scene through as references", async () => {
    const { engine, story, paintWith, sent, store, platform } = await rig();
    const { chatId, messageId } = await story(["Mira"], { withAvatars: true });
    const { id: otherId } = await engine.request("characters.save", {
      ...person("Other"),
      avatar: avatar(77),
    });
    const other = (await engine.request("characters.get", { id: otherId })).avatarHash as string;
    const { storeFile } = await import("../src/library/characters.js");
    const plain = await storeFile(
      store,
      platform.files,
      new Uint8Array([...PNG, 200]),
      "image/png",
    );
    await store.batch([plain.statement]);
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "g",
    );
    const paint = (references: string[]) =>
      engine.request("pictures.paint", {
        request: { ...REQUEST, references },
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      });
    for (const references of [[other], [plain.hash], ["f".repeat(64)], ["a", "b", "c", "d", "e"]]) {
      await expect(paint(references)).rejects.toMatchObject({ code: "INVALID" });
    }
    expect(sent).toHaveLength(0);
  });

  it("keeps no picture for a message deleted while it was painted, and checks the request", async () => {
    const { engine, store, canned, story, paintWith } = await rig();
    const { chatId, messageId } = await story();
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "g",
    );
    canned.push(async () => {
      await engine.request("messages.delete", { chatId, messageId });
      return reply({
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: "image/png", data: B64 } }] } },
        ],
      });
    });
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "ai",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await store.all("SELECT 1 FROM pictures")).toEqual([]);
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const next = await story();
    await expect(
      engine.request("pictures.paint", {
        request: { ...REQUEST, size: "huge" as "square" },
        purpose: "moment",
        chatId: next.chatId,
        messageId: next.messageId,
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("needs a real message or subject to paint for", async () => {
    const { engine, story, paintWith } = await rig();
    const { chatId, characterIds } = await story();
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "g",
    );
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "moment",
        chatId,
        messageId: "nope",
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      engine.request("pictures.paint", { request: REQUEST, purpose: "portrait", madeBy: "user" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      engine.request("pictures.paint", {
        request: REQUEST,
        purpose: "portrait",
        characterId: characterIds[0],
        personaId: "x",
        madeBy: "user",
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("saves a portrait that can be listed and used as the face", async () => {
    const { engine, canned, paintWith, story } = await rig();
    const { characterIds } = await story();
    await paintWith("openai-completions", "https://images.example.com/v1", "flux-dev");
    canned.push(reply({ data: [{ b64_json: B64 }] }));
    const made = await engine.request("pictures.paint", {
      request: REQUEST,
      purpose: "portrait",
      characterId: characterIds[0],
      madeBy: "user",
    });
    expect(made).toMatchObject({
      kind: "portrait",
      characterId: characterIds[0],
      chatId: null,
      messageId: null,
    });
    expect(await engine.request("pictures.list", { characterId: characterIds[0] })).toEqual([made]);
  });
});

describe("looks, and trying a painter", () => {
  it("drafts a short looks text without saving it", async () => {
    const { ai, engine } = await rig();
    ai.next(["  Tall,\n silver hair.  "]);
    expect(
      await engine.request("pictures.draftLooks", { name: "Mira", description: "A tall woman" }),
    ).toEqual({
      looks: "Tall, silver hair.",
    });
    expect(String(ai.requests.at(-1)?.body.messages.at(-1)?.content)).toContain("A tall woman");
    ai.next(["x".repeat(900)]);
    expect(
      (await engine.request("pictures.draftLooks", { name: "Mira", description: "A tall woman" }))
        .looks,
    ).toHaveLength(700);
    await expect(
      engine.request("pictures.draftLooks", { name: "Mira", description: "  " }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("paints a fixed request and keeps only the file", async () => {
    const { engine, canned, paintWith, sent, store, usageRows } = await rig();
    await expect(engine.request("pictures.try")).rejects.toMatchObject({ code: "NO_MODEL" });
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    canned.push(reply({ data: [{ b64_json: B64 }] }));
    const { hash } = await engine.request("pictures.try");
    expect(body(sent[0] as StreamFetchRequest)).toMatchObject({ size: "1024x1024" });
    expect(await store.one("SELECT hash FROM files WHERE hash = ?", [hash])).toEqual({ hash });
    expect(await store.all("SELECT id FROM pictures")).toEqual([]);
    expect((await usageRows()).at(-1)).toMatchObject({ purpose: "picture", outcome: "complete" });
  });
});

describe("a new character from pictures", () => {
  it("writes the story fields from the pictures and the user's words", async () => {
    const { ai, engine } = await rig();
    const one = await engine.request("files.add", { file: avatar(1) });
    const two = await engine.request("files.add", { file: avatar(2) });
    ai.next([
      `Here: ${JSON.stringify({
        description: " {{char}} keeps the lighthouse. ",
        personality: "Patient",
        scenario: "A storm",
        greeting: "*waves* Hello, {{user}}.",
        exampleDialogue: "<START>",
        looks: "Grey coat",
        tags: ["sea", 3, " quiet "],
      })}`,
    ]);
    const draft = await engine.request("pictures.draftCharacter", {
      name: "Ada",
      details: "A lighthouse keeper",
      setting: "A rocky coast",
      pictures: [one.hash, two.hash],
      model: null,
    });
    expect(draft).toEqual({
      description: "{{char}} keeps the lighthouse.",
      personality: "Patient",
      scenario: "A storm",
      greeting: "*waves* Hello, {{user}}.",
      exampleDialogue: "<START>",
      looks: "Grey coat",
      tags: ["sea", "quiet"],
    });
    const content = ai.requests.at(-1)?.body.messages.at(-1)?.content as unknown as {
      type: string;
      text?: string;
    }[];
    expect(content.filter((part) => part.type !== "text")).toHaveLength(2);
    expect(content[0]?.text).toContain("A rocky coast");
    ai.next(["no json here"]);
    await expect(
      engine.request("pictures.draftCharacter", {
        name: "Ada",
        details: "",
        setting: "",
        pictures: [],
        model: null,
      }),
    ).rejects.toMatchObject({ code: "PICTURE_WRITER_FAILED" });
    await expect(
      engine.request("pictures.draftCharacter", {
        name: " ",
        details: "",
        setting: "",
        pictures: [],
        model: null,
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("drafts and paints a portrait for an unsaved character from the uploaded pictures", async () => {
    const { ai, engine, canned, paintWith, sent, store } = await rig();
    const one = await engine.request("files.add", { file: avatar(1) });
    const two = await engine.request("files.add", { file: avatar(2) });
    await paintWith(
      "google-generative-ai",
      "https://generativelanguage.googleapis.com/v1beta",
      "g",
    );
    ai.next([WRITTEN()]);
    const drafted = await engine.request("pictures.draftPortrait", {
      name: "Ada",
      description: "A lighthouse keeper",
      looks: "Grey coat",
      scenario: "A storm on a rocky coast",
      references: [one.hash, two.hash],
    });
    const prompt = String(ai.requests.at(-1)?.body.messages.at(-1)?.content);
    expect(prompt).toContain("Grey coat");
    expect(prompt).toContain("A storm on a rocky coast");
    expect(prompt).not.toContain("calm background");
    expect(drafted.request.size).toBe("portrait");
    expect(drafted.request.references).toEqual([one.hash, two.hash]);
    expect(drafted.references).toEqual([
      { hash: one.hash, name: "Ada 1" },
      { hash: two.hash, name: "Ada 2" },
    ]);
    canned.push(
      reply({
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: "image/png", data: B64 } }] } },
        ],
      }),
    );
    const { hash } = await engine.request("pictures.paintCharacter", {
      request: { ...drafted.request, references: [one.hash] },
    });
    expect(body(sent[0] as StreamFetchRequest).contents[0].parts).toHaveLength(2);
    expect(await store.one("SELECT hash FROM files WHERE hash = ?", [hash])).toEqual({ hash });
    expect(await store.all("SELECT id FROM pictures")).toEqual([]);
    await expect(
      engine.request("pictures.paintCharacter", {
        request: { ...drafted.request, prompt: "   " },
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      engine.request("pictures.paintCharacter", {
        request: { ...drafted.request, references: ["f".repeat(64)] },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("suiting the prompt to the model", () => {
  const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
  const sceneWith = (more = {}) => ({
    place: "a ferry",
    light: "dusk",
    framing: "waist up",
    people: [{ name: "Mira", wears: "a torn green cloak", doing: "leaning on the rail" }],
    prompt: "Mira leans on the rail in a torn green cloak",
    leaveOut: "",
    ...more,
  });
  const asked = (ai: Awaited<ReturnType<typeof fakeAi>>) =>
    String(ai.requests.at(-1)?.body.messages.at(-1)?.content);

  it("keeps the looks of those with a portrait away from the writer, and names each picture", async () => {
    const { ai, engine, story, paintWith, canned, sent } = await rig();
    const { chatId, messageId } = await story(["Mira"], { withAvatars: true });
    await paintWith("google-generative-ai", GEMINI, "gemini-image");
    ai.next([JSON.stringify(sceneWith())]);
    const { request } = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(asked(ai)).toContain('"hasPortrait": true');
    expect(asked(ai)).not.toContain("silver hair");
    expect(asked(ai)).not.toContain("freckles");
    expect(request.sheet?.people[0]?.wears).toBe("a torn green cloak");

    const picture = {
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: B64 } }] } }],
    };
    const paint = async (one: typeof request) => {
      canned.push(reply(picture));
      await engine.request("pictures.paint", {
        request: one,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      });
      return body(sent.at(-1) as StreamFetchRequest).contents[0].parts[0].text as string;
    };
    expect(await paint(request)).toContain("Image 1 is Mira.");
    // Her picture was switched off before painting, so words have to do.
    const without = await paint({ ...request, references: [] });
    expect(without).toContain("Mira: Mira has silver hair.");
    expect(without).not.toContain("Image 1");
  });

  it("describes in words the people the model has no room for", async () => {
    const { ai, engine, story, paintWith } = await rig();
    const { chatId, messageId } = await story(["A", "B", "C", "D", "Elin"], { withAvatars: true });
    await paintWith("google-generative-ai", GEMINI, "gemini-image");
    ai.next([JSON.stringify(sceneWith())]);
    await engine.request("pictures.draft", { purpose: "moment", chatId, messageId });
    expect(asked(ai).match(/"hasPortrait": true/g)).toHaveLength(4);
    expect(asked(ai)).toContain("Elin has silver hair");
    expect(asked(ai)).toContain("Pat is tall with freckles");
  });

  it("splits the usual outfit from what stays the same", async () => {
    const { ai, engine, story } = await rig();
    const { chatId, messageId } = await story(["Mira"], {
      personaLooks: "Tall, freckles\nUsually wears: a red scarf",
    });
    ai.next([JSON.stringify(sceneWith())]);
    await engine.request("pictures.draft", { purpose: "moment", chatId, messageId });
    expect(asked(ai)).toContain('"features": "Tall, freckles"');
    expect(asked(ai)).toContain('"usualOutfit": "a red scarf"');
  });

  it("starts from the nearest earlier picture on the same branch", async () => {
    const { ai, engine, story, paintWith, canned } = await rig();
    const { chatId, messageId } = await story();
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    const newest = async () =>
      (
        (await engine.request("messages.page", { chatId })) as unknown as {
          messages: { id: string }[];
        }
      ).messages.at(-1)?.id as string;
    const draw = async (id: string, wears: string) => {
      ai.next([JSON.stringify(sceneWith({ people: [{ name: "Mira", wears, doing: "" }] }))]);
      const { request } = await engine.request("pictures.draft", {
        purpose: "moment",
        chatId,
        messageId: id,
      });
      const text = asked(ai);
      canned.push(reply({ data: [{ b64_json: B64 }] }));
      await engine.request("pictures.paint", {
        request,
        purpose: "moment",
        chatId,
        messageId: id,
        madeBy: "user",
      });
      return text;
    };
    expect(await draw(messageId, "a green cloak")).not.toContain("Earlier picture");
    await say(engine, chatId, "The cloak tears.");
    const first = await newest();
    expect(await draw(first, "a torn cloak")).toMatch(/2 messages before:\n.*a green cloak/);
    const other = ended(engine, chatId);
    await engine.request("turn.regenerate", { chatId, messageId: first });
    await other;
    const swiped = await newest();
    expect(swiped).not.toBe(first);
    const again = await draw(swiped, "a green cloak");
    expect(again).toContain("a green cloak");
    expect(again).not.toContain("a torn cloak");
  });

  it("writes tags for a model that wants them, with what that model expects around them", async () => {
    const { ai, engine, story, paintWith, canned, sent } = await rig();
    const { chatId, messageId } = await story(["Mira"], { withAvatars: true });
    await paintWith("openai-completions", "https://images.example.com/v1", "ponyDiffusionV6XL");
    ai.next([
      JSON.stringify(sceneWith({ prompt: "1girl, silver hair, cloak", leaveOut: "rain, text" })),
    ]);
    const { request } = await engine.request("pictures.draft", {
      purpose: "moment",
      chatId,
      messageId,
    });
    expect(asked(ai)).toContain("Danbooru");
    expect(asked(ai)).toContain("Mira has silver hair");
    expect(request.references).toEqual([]);
    expect(request.prompt).toBe("score_9, score_8_up, score_7_up, 1girl, silver hair, cloak");
    expect(request.leaveOut).toMatch(/^score_6, .*, text, rain$/);
    canned.push(reply({ data: [{ b64_json: B64 }] }));
    await engine.request("pictures.paint", {
      request,
      purpose: "moment",
      chatId,
      messageId,
      madeBy: "user",
    });
    expect(body(sent[0] as StreamFetchRequest)).toMatchObject({
      prompt: request.prompt,
      negative_prompt: request.leaveOut,
    });
  });
});

describe("the backdrop of a story", () => {
  it("is painted quietly, stays out of the chat, and follows the story to a new place", async () => {
    const { ai, engine, canned, sent, stages, paintWith, story } = await rig();
    const { chatId, messageId } = await story();
    // Nobody speaks in this test, so opening voice mode fails after it has looked at the backdrop.
    const look = () =>
      engine.request("talk.open", { chatId, size: "landscape" }).catch(() => undefined);
    const latest = async () => (await engine.request("talk.backdrop", { chatId }))?.hash;
    const scene = (place: string) =>
      WRITTEN({ prompt: place, people: [], place, light: "dusk", framing: "wide" });
    const picture = (seed: number) =>
      reply({ data: [{ b64_json: Buffer.from([...PNG, seed]).toString("base64") }] });
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    await look();
    expect(await latest()).toBeUndefined();
    expect(ai.requests).toHaveLength(0);

    await engine.request("settings.set", { talkBackdrop: true });
    ai.next([scene("An empty tavern")]);
    canned.push(picture(1));
    await look();
    await expect.poll(latest).toBeDefined();
    const first = await latest();
    const asked = JSON.stringify(ai.requests[0]?.body.messages);
    expect(asked).toContain("Nobody is in it");
    expect(asked).toContain("landscape, wider than tall");
    expect(sent).toHaveLength(1);
    expect(stages).toEqual([]);
    expect(await engine.request("pictures.list", { messageIds: [messageId] })).toEqual([]);

    // Nothing happens until the person has said a few things, and then only in a new place.
    await say(engine, chatId, "Hello");
    await look();
    await say(engine, chatId, "Nice place");
    ai.next(["backdrop: fits"]);
    await look();
    await expect.poll(() => ai.requests.length).toBe(4);
    expect(JSON.stringify(ai.requests[3]?.body.messages)).toContain("An empty tavern; dusk");
    await say(engine, chatId, "Let's go to the harbour");
    ai.next(["backdrop: changed"], [scene("A foggy harbour")]);
    canned.push(picture(2));
    await look();
    await expect.poll(latest).not.toBe(first);
    expect(sent).toHaveLength(2);
  });

  it("keeps the old one when a new one can't be made, and doesn't try at every turn", async () => {
    const { ai, engine, canned, sent, stages, paintWith, story } = await rig();
    const { chatId } = await story();
    await paintWith("openai-completions", "https://api.openai.com/v1", "gpt-image-1");
    await engine.request("settings.set", { talkBackdrop: true });
    const look = () => engine.request("talk.open", { chatId }).catch(() => undefined);
    ai.next([WRITTEN({ people: [] })]);
    canned.push(reply({ error: { message: "no" } }, 401));
    await look();
    await expect.poll(() => sent.length).toBe(1);
    await say(engine, chatId, "Hello");
    await look();
    expect(ai.requests).toHaveLength(2);
    expect(await engine.request("talk.backdrop", { chatId })).toBeNull();
    expect(stages).toEqual([]);
  });
});
