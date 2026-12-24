import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { PlatformBridge, StreamFetchRequest } from "@thelazyinn/platform";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { createEngine } from "../src/index.js";
import { expectedWords } from "../src/speech/expected-words.js";
import { person } from "./engine-setup.js";
import { fakeAi } from "./fake-ai.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const LISTS: Record<string, unknown> = {
  "https://openrouter.ai/api/v1/audio/transcriptions/models": {
    data: [
      {
        id: "acme/ear",
        output_modalities: [
          {
            type: "transcription",
            supported_parameters: { keyterms: { type: "array", max_items: 3 } },
          },
        ],
      },
      { id: "acme/plain", output_modalities: [{ type: "transcription" }] },
    ],
  },
  "https://api.nano-gpt.com/api/v1/audio-models?type=stt": {
    data: [
      { id: "scribe", pricing: { per_minute: 0.6, minimum_billable_seconds: 10 } },
      { id: "qwen-voice-clone", pricing: { per_minute: 1 } },
      { id: "Elevenlabs-STT", pricing: { per_minute: 1 } },
    ],
  },
  "https://api.elevenlabs.io/v1/models": [{ model_id: "eleven_v3", can_do_text_to_speech: true }],
  "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000": {
    models: [
      { name: "models/gemini-9-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemma-9", supportedGenerationMethods: ["generateContent"] },
    ],
  },
};

const SOUND = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);

async function rig(service: string, modelId: string, answer: () => Response) {
  const real = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-dictation-")));
  cleanups.push(() => real.close());
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const lists = { now: LISTS };
  const platform: PlatformBridge = {
    ...real,
    streamFetch: async (request: StreamFetchRequest) => {
      const { url, body, headers } = request;
      if (/^http:\/\/(127\.0\.0\.1|localhost)/.test(url)) return real.streamFetch(request);
      if (!body) {
        const list = lists.now[url];
        if (!list && LISTS[url]) return new Response("down", { status: 503 });
        return new Response(JSON.stringify(list ?? { data: [] }));
      }
      if (typeof body === "string") sent.push({ url, body: JSON.parse(body) });
      else {
        const form = await new Response(new Uint8Array(body), {
          headers: { "content-type": headers?.["content-type"] ?? "" },
        }).formData();
        const fields: Record<string, unknown> = {};
        for (const name of new Set(form.keys())) {
          const [first, ...more] = form.getAll(name);
          fields[name] =
            typeof first === "string" ? (more.length > 0 ? [first, ...more] : first) : "a file";
        }
        sent.push({ url, body: fields });
      }
      return answer();
    },
  };
  const engine = createEngine({
    platform,
    appVersion: "test",
    pictures: { prepare: async (picture) => picture },
  });
  expect((await engine.request("app.start")).status).toBe("ready");
  const offered = (await engine.request("connections.services")).find(({ id }) => id === service);
  if (!offered) throw new Error(`no service ${service}`);
  const { id: connectionId } = await engine.request("connections.save", {
    service,
    name: "Ear",
    protocol: offered.protocol,
    baseUrl: offered.baseUrl,
    usesKey: true,
    key: "ear-key",
  });
  await engine.request("connections.test", { id: connectionId });
  await engine.request("settings.set", { dictationModel: { connectionId, modelId } });
  const { id: characterId } = await engine.request("characters.save", {
    ...person("Mirelle"),
    greetings: ["You see the Vale of Osk and then Tharn arrives. Tharn waves."],
  });
  const { id: chatId } = await engine.request("chats.create", { characterIds: [characterId] });
  const say = (seconds = 4) => engine.request("dictation.write", { chatId, sound: SOUND, seconds });
  const offers = async () =>
    (await engine.request("models.list", { connectionId, ability: "dictation" })).map(
      ({ id }) => id,
    );
  const usage = () =>
    new Store(platform.db).all<Record<string, unknown>>(
      "SELECT purpose, outcome, amount, unit, costUsd, costSource FROM usage_log",
    );
  return { engine, sent, say, usage, offers, lists, connectionId, chatId };
}

const json = (body: unknown) => () => new Response(JSON.stringify(body));

describe("dictation", () => {
  it("sends OpenRouter the sound and the names, and notes the real cost", async () => {
    const s = await rig(
      "openrouter",
      "acme/ear",
      json({ text: " Hello  Mirelle. ", usage: { seconds: 4, cost: 0.002 } }),
    );
    expect(await s.engine.request("dictation.about")).toEqual({ words: 3, wordsCostExtra: false });
    expect(await s.say()).toBe("Hello Mirelle.");
    expect(s.sent[0]).toMatchObject({
      url: "https://openrouter.ai/api/v1/audio/transcriptions",
      body: {
        model: "acme/ear",
        input_audio: { data: Buffer.from(SOUND).toString("base64"), format: "wav" },
      },
    });
    const words = s.sent[0]?.body.keyterms as string[];
    expect(words).toHaveLength(3);
    expect(words).toContain("Mirelle");
    expect(await s.usage()).toEqual([
      {
        purpose: "dictation",
        outcome: "complete",
        amount: 4,
        unit: "seconds",
        costUsd: 0.002,
        costSource: "provider",
      },
    ]);
  });

  it("sends no names when they are switched off or not supported", async () => {
    const off = await rig("openrouter", "acme/ear", json({ text: "Hi" }));
    await off.engine.request("settings.set", { dictationWords: false });
    await off.say();
    expect(off.sent[0]?.body).not.toHaveProperty("keyterms");
    const plain = await rig("openrouter", "acme/plain", json({ text: "Hi" }));
    await plain.say();
    expect(plain.sent[0]?.body).not.toHaveProperty("keyterms");
  });

  it("sends NanoGPT a form, hides tools that aren't dictation and estimates the cost", async () => {
    const s = await rig("nanogpt", "scribe", json({ text: "Hi" }));
    expect(await s.offers()).toEqual(["scribe"]);
    await s.say(4);
    expect(s.sent[0]).toEqual({
      url: "https://api.nano-gpt.com/api/v1/audio/transcriptions",
      body: { file: "a file", model: "scribe" },
    });
    const [row] = await s.usage();
    expect(row?.costSource).toBe("estimate");
    expect(row?.costUsd).toBeCloseTo(0.1);
  });

  it("sends ElevenLabs its own form and says that names cost extra", async () => {
    const s = await rig("elevenlabs", "scribe_v3", json({ text: "Hi" }));
    expect(await s.offers()).toEqual(["scribe_v2", "scribe_v3"]);
    expect(await s.engine.request("dictation.about")).toMatchObject({ wordsCostExtra: true });
    await s.say();
    expect(s.sent[0]).toMatchObject({
      url: "https://api.elevenlabs.io/v1/speech-to-text",
      body: { file: "a file", model_id: "scribe_v3", tag_audio_events: "false" },
    });
    expect(s.sent[0]?.body.keyterms).toContain("Mirelle");
  });

  it("asks Vertex AI the way it wants to be asked", async () => {
    const s = await rig(
      "google-vertex",
      "gemini-helium",
      json({
        candidates: [{ content: { parts: [{ text: "hm", thought: true }, { text: "Hello." }] } }],
      }),
    );
    expect(await s.offers()).toEqual(["gemini-helium"]);
    s.sent.length = 0;
    expect(await s.say()).toBe("Hello.");
    expect(s.sent[0]?.url).toMatch(/publishers\/google\/models\/gemini-helium:generateContent$/);
    expect(JSON.stringify(s.sent[0]?.body)).toContain("Mirelle");
  });

  it("asks a Gemini model that listens, and keeps nothing at Google", async () => {
    const s = await rig(
      "google",
      "gemini-9-flash",
      json({
        steps: [
          { type: "thought", content: [{ type: "text", text: "hm" }] },
          { type: "model_output", content: [{ type: "text", text: "Hello there." }] },
        ],
        usage: { total_input_tokens: 130, total_output_tokens: 4 },
      }),
    );
    expect(await s.offers()).toEqual(["gemini-9-flash"]);
    expect(await s.say()).toBe("Hello there.");
    expect(s.sent[0]).toMatchObject({
      url: "https://generativelanguage.googleapis.com/v1beta/interactions",
      body: { model: "gemini-9-flash", store: false },
    });
    expect(JSON.stringify(s.sent[0]?.body.input)).toContain("Mirelle");
  });

  it("reports what the service said when it refuses", async () => {
    const s = await rig(
      "openrouter",
      "acme/ear",
      () => new Response(JSON.stringify({ error: { message: "Empty" } }), { status: 402 }),
    );
    await expect(s.say()).rejects.toMatchObject({ code: "NO_CREDIT" });
    expect(await s.usage()).toEqual([]);
  });

  it("still connects when one of the service's side lists is down, and keeps what it knew", async () => {
    const s = await rig("openrouter", "acme/ear", () => new Response("{}"));
    const { "https://openrouter.ai/api/v1/audio/transcriptions/models": ears, ...others } = LISTS;
    expect(ears).toBeDefined();
    s.lists.now = others;
    await s.engine.request("connections.test", { id: s.connectionId });
    expect(await s.offers()).toContain("acme/ear");
  });

  it("counts an answer that can't be read, which may still be paid for", async () => {
    const s = await rig("openrouter", "acme/ear", () => new Response("<html>"));
    await expect(s.say()).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(await s.usage()).toMatchObject([{ purpose: "dictation", outcome: "failed" }]);
  });
});

describe("the language and the story's own words", () => {
  it.each([
    ["openrouter", "acme/ear", { language: "hi" }],
    ["nanogpt", "scribe", { language: "hi" }],
    ["elevenlabs", "scribe_v3", { language_code: "hi" }],
  ])("tells %s the language", async (service, modelId, expected) => {
    const s = await rig(service, modelId, json({ text: "Hi" }));
    await s.engine.request("settings.set", { voiceLanguage: "hi" });
    await s.say();
    expect(s.sent[0]?.body).toMatchObject(expected);
  });

  it("finds unusual words with the helper model, and adds to them as the story goes on", async () => {
    const s = await rig("elevenlabs", "scribe_v3", json({ text: "Hi" }));
    const ai = await fakeAi();
    cleanups.push(() => ai.close());
    const { id: connectionId } = await s.engine.request("connections.save", {
      name: "Writer",
      protocol: "openai-completions",
      baseUrl: ai.url,
      usesKey: false,
    });
    await s.engine.request("settings.set", {
      mainModel: { connectionId, modelId: "test-model" },
      autoTitles: false,
    });
    const { chatId } = s;
    const words = () => s.engine.request("dictation.words", { chatId });
    ai.next(['{"words": ["Osk", "Tharn", "Nowhere"]}']);
    await s.say();
    await expect.poll(words, { timeout: 2_000 }).toEqual(["Osk", "Tharn"]);

    await s.engine.request("dictation.saveWords", { chatId, words: ["Osk"] });
    await s.say();
    expect(s.sent.at(-1)?.body.keyterms).toEqual(expect.arrayContaining(["Mirelle", "Osk"]));
    expect(ai.requests).toHaveLength(1);

    for (const text of ["We drink skarn.", "Then more.", "And more."]) {
      await s.engine.request("turn.send", { chatId, text, noReply: true });
    }
    ai.next(["Tharn nods."], ['{"words": ["skarn", "Tharn"]}']);
    await s.engine.request("turn.send", { chatId, text: "To the ship." });
    await expect.poll(words, { timeout: 2_000 }).toEqual(["skarn", "Osk"]);

    await s.engine.request("chats.delete", { ids: [chatId] });
    expect(await words()).toEqual([]);
  });
});

describe("the words to listen for", () => {
  it("puts the story's names first, then the ones messages mention most", () => {
    const words = expectedWords({
      names: ["Mara", "The *Old* Mill", "A note about how magic works in this very odd world"],
      texts: [
        "He met Tharn near the Vale. Then I'm off, said Tharn's brother.",
        "And there is Tharn again, with Osk Dey.",
      ],
    });
    expect(words).toEqual(["Mara", "The Old Mill", "Tharn", "Vale", "Osk Dey"]);
  });

  it("leaves out names no service would take", () => {
    expect(
      expectedWords({ names: ["{{user}}", "x".repeat(60), "42", "mara", "Mara"], texts: [] }),
    ).toEqual(["user", "mara"]);
  });
});
