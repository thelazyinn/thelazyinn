/** What every service adapter has to get right, run against a stand-in for each service. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import type { StreamFetchRequest } from "@thelazyinn/platform";
import { describe, expect, it } from "vitest";
import { SCHEMA_V6 } from "../src/db/schema.js";
import { MIGRATIONS, openStore } from "../src/db/store.js";
import { createEngine } from "../src/index.js";
import {
  ADAPTERS,
  abilitiesOf,
  adapterFor,
  CUSTOM,
  modelCan,
  serviceOf,
} from "../src/services/adapters.js";
import { download } from "../src/services/http.js";
import { joinModels } from "../src/services/models.js";
import { nearestSize } from "../src/services/pictures.js";
import type { Ability, PaintContext, ServiceAdapter } from "../src/services/types.js";
import { PNG, setup } from "./engine-setup.js";

/** A list as each service really writes it, and what each model must turn into. */
const LISTS: Record<string, { answers: Record<string, unknown>; can: Record<string, Ability[]> }> =
  {
    openrouter: {
      answers: {
        "/models": {
          data: [
            {
              id: "a/writer",
              name: "Writer",
              context_length: 200_000,
              architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
              pricing: { prompt: "0.000003", completion: "0.000015" },
            },
            { id: "a/writer:batch", architecture: { output_modalities: ["text"] } },
            { id: "g/both", architecture: { output_modalities: ["text", "image"] } },
          ],
        },
        "/images/models": {
          data: [
            { id: "g/both", supported_parameters: { input_references: { min: 0, max: 14 } } },
            { id: "r/remove-background", supported_parameters: { input_references: { min: 1 } } },
          ],
        },
        "/models?output_modalities=decisions": {
          data: [
            { id: "t/chooser", architecture: { output_modalities: ["decisions"] } },
            { id: "a/writer", architecture: { output_modalities: ["text"] } },
          ],
        },
        "/audio/speech/models": {
          data: [
            {
              id: "v/voice",
              output_modalities: [
                { type: "speech", supported_parameters: { voice: { values: ["ann"] } } },
              ],
            },
          ],
        },
        "/models?output_modalities=speech": {
          data: [{ id: "v/voice", pricing: { prompt: "0.00001", completion: "0" } }],
        },
        "/audio/transcriptions/models": {
          data: [{ id: "e/ear", output_modalities: [{ type: "transcription" }] }],
        },
      },
      can: {
        "a/writer": ["text"],
        "g/both": ["text", "pictures"],
        "t/chooser": ["decisions"],
        "v/voice": ["speech"],
        "e/ear": ["dictation"],
      },
    },
    nanogpt: {
      answers: {
        "/models?detailed=true": {
          data: [
            {
              id: "writer",
              capabilities: { vision: true },
              pricing: { prompt: 3, completion: 15 },
            },
            { id: "gone", available: false },
          ],
        },
        "/images/models": {
          data: [
            {
              id: "painter",
              architecture: { input_modalities: ["text", "image"] },
              supported_parameters: { max_input_images: 3, resolutions: ["1024x1024"] },
              pricing: { per_image: { "1024x1024": 0.03 } },
            },
            { id: "upscaler", architecture: { input_modalities: ["image"] } },
            { id: "b/fibo-edit", architecture: { input_modalities: ["text", "image"] } },
          ],
        },
        "/audio-models?type=tts": {
          data: [
            {
              id: "speaker",
              supported_parameters: { voices: ["ann"], max_chars: 4000 },
              pricing: { per_thousand_chars: 0.03 },
            },
            { id: "Elevenlabs-Music", pricing: { per_thousand_chars: 1 } },
            { id: "vocal-remover", supported_parameters: { voices: ["ann"] } },
          ],
        },
        "/audio-models?type=stt": {
          data: [{ id: "listener", pricing: { per_minute: 0.003 } }, { id: "minimax-voice-clone" }],
        },
        "/decision-models": {
          data: [
            {
              id: "chooser",
              architecture: { output_modalities: ["decisions"] },
              pricing: { prompt: 0.04, completion: 0 },
            },
          ],
        },
      },
      can: {
        writer: ["text"],
        painter: ["pictures"],
        chooser: ["decisions"],
        speaker: ["speech"],
        listener: ["dictation"],
      },
    },
    comfyui: {
      answers: {
        "/system_stats": { system: { comfyui_version: "0.9" } },
        "/object_info/CheckpointLoaderSimple": {
          CheckpointLoaderSimple: {
            input: { required: { ckpt_name: [["pony.safetensors"], {}] } },
          },
        },
      },
      can: { workflow: ["pictures"], "pony.safetensors": ["pictures"] },
    },
    openai: {
      answers: {
        "/models": {
          data: ["gpt-5", "gpt-image-1", "text-embedding-3-small", "whisper-1", "tts-1"].map(
            (id) => ({ id }),
          ),
        },
      },
      can: {
        "gpt-5": ["text"],
        "gpt-image-1": ["pictures"],
        "text-embedding-3-small": [],
        "whisper-1": [],
        "tts-1": [],
      },
    },
    google: {
      answers: {
        "/models?pageSize=1000": {
          models: [
            { name: "models/gemini-pro", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-flash-image", supportedGenerationMethods: ["generateContent"] },
            { name: "models/embedding", supportedGenerationMethods: ["embedContent"] },
            { name: "models/gemini-3.8-flash-tts" },
          ],
        },
      },
      can: {
        "gemini-pro": ["text", "dictation"],
        "gemini-flash-image": ["pictures"],
        "gemini-3.8-flash-tts": ["speech"],
      },
    },
    anthropic: {
      answers: { "/v1/models?limit=1000": { data: [{ id: "claude", display_name: "Claude" }] } },
      can: { claude: ["text"] },
    },
    together: {
      // This service answers with a bare list.
      answers: {
        "/models": [
          { id: "m/chat", type: "chat" },
          { id: "b/flux", type: "image" },
          { id: "e/m5", type: "embedding" },
        ],
      },
      can: { "m/chat": ["text"], "b/flux": ["pictures"], "e/m5": [] },
    },
    elevenlabs: {
      answers: {
        "/models": [
          { model_id: "eleven_v3", can_do_text_to_speech: true },
          { model_id: "eleven_changer", can_do_text_to_speech: false },
        ],
      },
      can: { eleven_v3: ["speech"], scribe_v3: ["dictation"], scribe_v2: ["dictation"] },
    },
    mistral: {
      answers: {
        "/models": {
          data: [
            { id: "mistral-large", capabilities: { completion_chat: true } },
            { id: "mistral-ocr", capabilities: { completion_chat: false } },
          ],
        },
      },
      can: { "mistral-large": ["text"] },
    },
  };

/** What a service that paints answers with. OpenAI's shape when it isn't named here. */
const PAINTED: Record<string, unknown> = {
  google: {
    candidates: [{ content: { parts: [{ inlineData: { data: PNG.toString("base64") } }] } }],
  },
};

function painting(adapter: ServiceAdapter, answer: () => Response) {
  const sent: StreamFetchRequest[] = [];
  const ctx: PaintContext = {
    platform: {
      streamFetch: async (request) => {
        sent.push(request);
        return answer();
      },
    },
    connection: {
      id: "c",
      name: "C",
      service: adapter.id,
      protocol: adapter.protocol,
      baseUrl: adapter.baseUrl,
      usesKey: adapter.usesKey,
    },
    modelId: "gpt-image-1",
    info: { paint: { references: 2, ratios: ["1:1", "2:3"], sizes: ["1K", "2K"] } },
    options: { kind: "instructions" },
    signal: new AbortController().signal,
    reference: async () => new Blob([PNG], { type: "image/png" }),
  };
  return { ctx, sent };
}

const REQUEST = { prompt: "A cup", leaveOut: "text", size: "portrait" as const, references: [] };
// ComfyUI works through several requests and has tests of its own.
const painters = ADAPTERS.filter((adapter) => adapter.pictures && adapter.id !== "comfyui");

describe.each(ADAPTERS.map((adapter) => [adapter.id, adapter] as const))("%s", (id, adapter) => {
  it("describes itself fully", () => {
    expect(ADAPTERS.filter((one) => one.id === id)).toHaveLength(1);
    expect(id).not.toBe(CUSTOM);
    expect(abilitiesOf(adapter).length).toBeGreaterThan(0);
    const { protocol } = new URL(adapter.baseUrl);
    expect(protocol).toBe(adapter.isLocal ? "http:" : "https:");
    if (adapter.usesKey) expect(adapter.keyPage).toMatch(/^https:/);
    expect(serviceOf({ baseUrl: `${adapter.baseUrl}/`, protocol: adapter.protocol })).toBe(id);
  });

  it("reads its model lists, and says what each model is for", () => {
    const known = LISTS[id];
    const answers = known?.answers ?? { "/models": { data: [{ id: "some-writer" }] } };
    expect(adapter.lists.map((list) => list.path)).toEqual(Object.keys(answers));
    const models = joinModels(adapter.lists.map((list) => list.read(answers[list.path])));
    expect(Object.fromEntries(models.map((model) => [model.id, modelCan(adapter, model)]))).toEqual(
      known?.can ?? { "some-writer": ["text"] },
    );
    for (const list of adapter.lists) {
      for (const odd of [null, {}, { data: "?" }, { data: [null, 3, {}] }]) {
        expect(list.read(odd)).toEqual([]);
      }
    }
  });
});

describe.each(painters.map((adapter) => [adapter.id, adapter] as const))(
  "pictures from %s",
  (id, adapter) => {
    const answer = PAINTED[id] ?? { data: [{ b64_json: PNG.toString("base64") }] };
    const paint = adapter.pictures?.paint as NonNullable<ServiceAdapter["pictures"]>["paint"];

    it("asks at its own address with the key, and reads the picture", async () => {
      const { ctx, sent } = painting(adapter, () => Response.json(answer));
      const made = await paint(ctx, REQUEST);
      expect(Buffer.from(await made.bytes.arrayBuffer()).equals(PNG)).toBe(true);
      expect(made).toMatchObject({ width: 1, height: 1 });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url.startsWith(`${adapter.baseUrl}/`)).toBe(true);
      expect(sent[0]?.connectionId).toBe("c");
      expect(String(sent[0]?.body)).toContain("A cup");
    });

    it("sends the reference pictures it says it takes", async () => {
      const { ctx, sent } = painting(adapter, () => Response.json(answer));
      const takes = adapter.pictures?.references(ctx.modelId, ctx.info, ctx.options) ?? 0;
      expect(takes).toBeGreaterThan(0);
      await paint(ctx, { ...REQUEST, references: ["h1", "h2"] });
      const body = sent[0]?.body;
      const text =
        typeof body === "string" ? body : Buffer.from(body as Uint8Array).toString("latin1");
      const inline = typeof body === "string" ? PNG.toString("base64") : PNG.toString("latin1");
      expect(text.split(inline)).toHaveLength(3);
    });

    it("says what went wrong", async () => {
      const refused = painting(adapter, () => new Response("{}", { status: 401 }));
      await expect(paint(refused.ctx, REQUEST)).rejects.toMatchObject({ code: "KEY_REFUSED" });
      const odd = painting(adapter, () => new Response("<html>"));
      await expect(paint(odd.ctx, REQUEST)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
      const empty = painting(adapter, () => Response.json({}));
      await expect(paint(empty.ctx, REQUEST)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    });
  },
);

describe.each(
  ADAPTERS.filter((one) => one.decisions).map((adapter) => [adapter.id, adapter] as const),
)("decisions from %s", (_, adapter) => {
  const decide = adapter.decisions?.decide as NonNullable<ServiceAdapter["decisions"]>["decide"];
  const request = {
    state: "A knock.",
    questions: { who: { question: "Who opens?", options: { Mara: "The keeper", Bo: "The cook" } } },
  };

  it("sends the options, and reads the choice and what it cost", async () => {
    const { ctx, sent } = painting(adapter, () =>
      Response.json({
        answers: {
          who: { type: "choice", choice: "Bo", confidence: 0.8 },
          odd: { type: "refusal" },
        },
        usage: { input_tokens: 40, output_tokens: 2, cost: 0.001 },
      }),
    );
    expect(await decide(ctx, request)).toEqual({
      answers: { who: { choice: "Bo", confidence: 0.8 } },
      inputTokens: 40,
      outputTokens: 2,
      costUsd: 0.001,
    });
    expect(sent[0]).toMatchObject({ url: `${adapter.baseUrl}/decisions`, connectionId: "c" });
    expect(JSON.parse(String(sent[0]?.body))).toMatchObject({
      state: "A knock.",
      questions: {
        who: {
          type: "choice",
          instructions: "Who opens?",
          criteria: request.questions.who.options,
        },
      },
    });
  });

  it("says what went wrong", async () => {
    const refused = painting(adapter, () => new Response("{}", { status: 401 }));
    await expect(decide(refused.ctx, request)).rejects.toMatchObject({ code: "KEY_REFUSED" });
    expect((await decide(painting(adapter, () => Response.json({})).ctx, request)).answers).toEqual(
      {},
    );
  });
});

describe("finding the service of a connection", () => {
  const openAi = "openai-completions" as const;
  it.each([
    ["by its address", { baseUrl: "https://openrouter.ai/api/v1" }, "openrouter"],
    [
      "by another address of the same service",
      { baseUrl: "https://nano-gpt.com/api/v1" },
      "nanogpt",
    ],
    ["unknown addresses are custom", { baseUrl: "https://example.com/v1" }, CUSTOM],
    [
      "an address changed by an older app wins over the name",
      { service: "openai", baseUrl: "https://openrouter.ai/api/v1" },
      "openrouter",
    ],
    [
      "a name that no longer fits doesn't stay",
      { service: "openai", baseUrl: "https://example.com/v1" },
      CUSTOM,
    ],
    [
      "a program on another computer keeps its name",
      { service: "ollama", baseUrl: "http://192.168.1.5:9999/v1" },
      "ollama",
    ],
    ["custom stays custom", { service: CUSTOM, baseUrl: "https://api.openai.com/v1" }, CUSTOM],
    [
      "a service from a newer app is custom",
      { service: "later", baseUrl: "https://l.com" },
      CUSTOM,
    ],
  ])("%s", (_, given, expected) => {
    expect(serviceOf({ protocol: openAi, ...given })).toBe(expected);
  });

  it("offers a custom server's unknown models for every job a server can do", () => {
    const adapter = adapterFor({ baseUrl: "https://example.com/v1", protocol: openAi });
    expect(modelCan(adapter, { id: "my-model", info: {} })).toEqual([
      "text",
      "pictures",
      "speech",
      "dictation",
    ]);
    expect(modelCan(adapter, { id: "flux-dev", info: {} })).toEqual(["pictures"]);
  });
});

describe("Google's prices", () => {
  const google = ADAPTERS.find(({ id }) => id === "google");
  const before = Date.UTC(2026, 11, 24);
  const after = Date.UTC(2027, 0, 1);

  it("knows what stories, voices and pictures cost", () => {
    expect(google?.prices?.("gemini-4-carbon", before)).toEqual({
      price: { input: 4, output: 20, cacheRead: 0.2 },
    });
    // Google gives 0.0045 dollars for ten seconds of this voice.
    const speech = google?.prices?.("gemini-3.8-flash-tts", after).speech;
    expect((speech?.perSecond ?? 0) * 10).toBeCloseTo(0.0045);
    expect(google?.prices?.("gemini-3-pro-image", before).paint?.perPicture).toBe(0.134);
    expect(google?.prices?.("gemini-of-tomorrow", before)).toEqual({});
  });

  it("ends the lower prices with the year 2026", () => {
    expect(google?.prices?.("gemini-3.8-flash", before).price).toMatchObject({ input: 0.75 });
    expect(google?.prices?.("gemini-3.8-flash", after).price).toMatchObject({ input: 1.5 });
  });
});

describe("picture sizes", () => {
  it.each([
    [["1024x1024", "832x1248", "1664x2496"], "portrait", "832x1248"],
    [["1024*1024", "1536*1024"], "landscape", "1536*1024"],
    [["1:1", "3:4", "2:3", "auto"], "portrait", "2:3"],
    [["square", "square_hd", "portrait_4_3"], "portrait", "portrait_4_3"],
    [["1k", "2k"], "square", "1k"],
    [["auto"], "square", undefined],
  ] as const)("picks from %j for %s", (sizes, size, expected) => {
    expect(nearestSize(sizes, size)).toBe(expected);
  });
});

describe("connections", () => {
  it("lists only the models that can do the job", async () => {
    const { engine, ai } = await setup();
    ai.setModels({ data: [{ id: "writer" }, { id: "flux-dev" }, { id: "text-embedding" }] });
    const { id: connectionId } = await engine.request("connections.save", {
      name: "Mine",
      protocol: "openai-completions",
      baseUrl: ai.url,
      usesKey: false,
    });
    await engine.request("connections.test", { id: connectionId });
    const list = async (ability?: Ability) =>
      (await engine.request("models.list", { connectionId, ability })).map((model) => model.id);
    expect(await list()).toEqual(["flux-dev", "text-embedding", "writer"]);
    expect(await list("text")).toEqual(["writer"]);
    expect(await list("pictures")).toEqual(["flux-dev", "writer"]);
    expect(await list("speech")).toEqual(["writer"]);
  });

  it("knows the services of connections made in version 0.4", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-v6-"));
    const old = createNodePlatform(dir);
    await openStore(old.db, {
      schema: {
        version: 6,
        build: () => [...SCHEMA_V6.map((sql) => ({ sql })), { sql: "PRAGMA user_version = 6" }],
        migrations: MIGRATIONS,
      },
    });
    await old.db.batch(
      "main",
      [
        ["a", "https://openrouter.ai/api/v1", "openai-completions"],
        ["b", "https://api.anthropic.com", "anthropic-messages"],
        ["c", "https://my.server/v1", "openai-completions"],
      ].map(([id, baseUrl, protocol]) => ({
        sql: `INSERT INTO connections (id, name, protocol, baseUrl, usesKey, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, 1, 1, 1)`,
        params: [id as string, `Mine ${id}`, protocol as string, baseUrl as string],
      })),
    );
    await old.vault.saveSecret("a", {
      secret: "kept-key",
      origin: "https://openrouter.ai",
      headerName: "authorization",
      headerPrefix: "Bearer ",
    });
    await old.close();

    const platform = createNodePlatform(dir);
    const engine = createEngine({ platform, appVersion: "test" });
    expect((await engine.request("app.start")).status).toBe("ready");
    const found = await engine.request("connections.list");
    expect(found.map((row) => [row.name, row.service, row.can, row.hasKey])).toEqual([
      ["Mine a", "openrouter", ["text", "pictures", "speech", "dictation", "decisions"], true],
      ["Mine b", "anthropic", ["text"], false],
      ["Mine c", CUSTOM, ["text", "pictures", "speech", "dictation"], false],
    ]);
    await platform.close();
  });
});

describe("downloading what a service points to", () => {
  it("stops once a file is larger than the app keeps", async () => {
    let sent = 0;
    const isStopped = { now: false };
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 100) controller.close();
        else controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        isStopped.now = true;
      },
    });
    const ctx = {
      platform: { streamFetch: async () => new Response(endless) },
      connection: { baseUrl: "https://service.example/v1" },
      signal: new AbortController().signal,
    } as unknown as PaintContext;
    const size = download(ctx, "https://files.example/a.png").then((file) => file.length);
    await expect(size).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
    expect(isStopped.now).toBe(true);
    expect(sent).toBeLessThan(45);
  });
});
