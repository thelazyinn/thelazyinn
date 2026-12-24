import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { PlatformBridge, StreamFetchRequest } from "@thelazyinn/platform";
import { afterEach, expect } from "vitest";
import { Store } from "../src/db/store.js";
import { createEngine, type EngineOptions, type Sound } from "../src/index.js";
import { person } from "./engine-setup.js";
import { fakeAi } from "./fake-ai.js";

export const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

type Sent = { url: string; body: Record<string, unknown>; signal?: AbortSignal };
const json = (body: unknown) => new Response(JSON.stringify(body));
export const pcm = (...samples: number[]) =>
  new Response(new Uint8Array(samples), { headers: { "content-type": "audio/pcm;rate=24000" } });

export const GOOGLE_VOICES =
  "https://generativelanguage.googleapis.com/v1beta/voices?page_size=1000";
export const LISTS: Record<string, unknown> = {
  "https://openrouter.ai/api/v1/audio/speech/models": {
    data: [
      {
        id: "acme/voice",
        name: "Voice",
        input_modalities: [{ type: "text", max_characters: 2000 }],
        output_modalities: [
          {
            type: "speech",
            supported_parameters: {
              voice: { values: ["ann", "bob", "cleo"] },
              response_format: { values: ["mp3", "pcm"] },
              speed: { min: 0.5, max: 1.5 },
            },
          },
        ],
      },
    ],
  },
  "https://openrouter.ai/api/v1/models?output_modalities=speech": {
    data: [{ id: "acme/voice", pricing: { prompt: "0.00001", completion: "0" } }],
  },
  "https://api.elevenlabs.io/v1/models": [
    { model_id: "eleven_v3", name: "Eleven v3", can_do_text_to_speech: true },
    { model_id: "eleven_sts", name: "Changer", can_do_text_to_speech: false },
  ],
  "https://api.elevenlabs.io/v2/voices?page_size=100": {
    voices: [{ voice_id: "v1", name: "Rachel", labels: { accent: "american" } }],
    has_more: false,
  },
  "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000": {
    models: [
      { name: "models/gemini-3.8-flash-tts", displayName: "Flash TTS" },
      { name: "models/gemini-9", supportedGenerationMethods: ["generateContent"] },
    ],
  },
  [GOOGLE_VOICES]: { voices: [] },
};

export async function rig(
  service = "openrouter",
  modelId = "acme/voice",
  more: Partial<EngineOptions> = {},
) {
  const ai = await fakeAi();
  cleanups.push(() => ai.close());
  const real = createNodePlatform(mkdtempSync(join(tmpdir(), "lazyinn-speech-")));
  cleanups.push(() => real.close());
  const sent: Sent[] = [];
  const sounds: (() => Response | Promise<Response>)[] = [];
  /** Addresses that answer with a file. */
  const served = new Map<string, (signal?: AbortSignal) => Response | Promise<Response>>();
  type Asked = Record<string, { instructions: string; criteria: Record<string, string> }>;
  type Answers = Partial<Record<string, string | { choice: string; confidence: number }>>;
  const chooser = { choose: (_: Asked, _state: string): Answers => ({}) };
  const platform: PlatformBridge = {
    ...real,
    streamFetch: async (request: StreamFetchRequest) => {
      if (request.url.startsWith(ai.url)) return real.streamFetch(request);
      const file = served.get(request.url);
      if (file) return file(request.signal);
      if (!request.body) return json(LISTS[request.url] ?? { data: [] });
      const { url, signal } = request;
      if (url.endsWith("/decisions")) {
        const { questions, state } = JSON.parse(String(request.body));
        const chosen = chooser.choose(questions, state);
        const answers = Object.entries(chosen).map(([name, said]) => [
          name,
          typeof said === "string" ? { choice: said } : said,
        ]);
        return json({ answers: Object.fromEntries(answers) });
      }
      if (url.endsWith(":countTokens")) return json({ totalTokens: 1 });
      sent.push({ url, signal, body: JSON.parse(String(request.body)) });
      return (sounds.shift() ?? (() => pcm(1, 0, 2, 0)))();
    },
  };
  const engine = createEngine({
    platform,
    appVersion: "test",
    pictures: { prepare: async (picture) => picture },
    ...more,
  });
  expect((await engine.request("app.start")).status).toBe("ready");
  const { id: textId } = await engine.request("connections.save", {
    name: "Writer",
    protocol: "openai-completions",
    baseUrl: ai.url,
    usesKey: false,
  });
  const offered = (await engine.request("connections.services")).find(({ id }) => id === service);
  if (!offered) throw new Error(`no service ${service}`);
  const { id: voiceId } = await engine.request("connections.save", {
    service,
    name: "Speaker",
    protocol: offered.protocol,
    baseUrl: offered.baseUrl,
    usesKey: true,
    key: "speaker-key",
  });
  await engine.request("connections.test", { id: voiceId });
  await engine.request("settings.set", {
    mainModel: { connectionId: textId, modelId: "test-model" },
    speechModel: { connectionId: voiceId, modelId },
    autoTitles: false,
    setUpStories: false,
    checkCards: false,
  });
  const store = new Store(platform.db);
  const story = async (greeting: string) => {
    const { id: characterId } = await engine.request("characters.save", {
      ...person("Mara"),
      greetings: [greeting],
    });
    const { id: chatId } = await engine.request("chats.create", { characterIds: [characterId] });
    const row = await store.one<{ id: string }>("SELECT id FROM messages WHERE chatId = ?", [
      chatId,
    ]);
    return { characterId, chatId, messageId: row?.id ?? "" };
  };
  return { ai, engine, store, platform, sent, sounds, served, chooser, voiceId, story };
}

export async function bytesOf({ bytes }: Sound): Promise<number[]> {
  const all: number[] = [];
  const reader = bytes.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    all.push(...next.value);
  }
  return all;
}

export async function listen(sounds: ReadableStream<Sound>): Promise<Sound[]> {
  const heard: Sound[] = [];
  const reader = sounds.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    heard.push(next.value);
    await bytesOf(next.value);
  }
  return heard;
}
