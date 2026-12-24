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
import { matchModels, readKnown, withKnown } from "../src/services/database.js";
import { download, httpError } from "../src/services/http.js";
import { joinModels } from "../src/services/models.js";
import { nearestSize } from "../src/services/pictures.js";
import type {
  Ability,
  ModelInfo,
  PaintContext,
  Protocol,
  ServiceAdapter,
} from "../src/services/types.js";
import { connected, PNG, say, setup, tale } from "./engine-setup.js";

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
    // It has no list to read. What it offers instead has a test of its own.
    "google-vertex": { answers: {}, can: {} },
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
const GEMINI_PAINTED = {
  candidates: [{ content: { parts: [{ inlineData: { data: PNG.toString("base64") } }] } }],
};
const PAINTED: Record<string, unknown> = {
  google: GEMINI_PAINTED,
  "google-vertex": GEMINI_PAINTED,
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

/** Rows as the shared model database really writes them, shortened. */
const DATABASE = {
  "gemini-helium": {
    canonical_id: "google/gemini-helium",
    type: "chat",
    family: "gemini-helium",
    modalities: { input: ["text", "image/png"], output: ["text"] },
    limit: { context: 1_000_000, output: 65_536 },
    cost: { text: { input: { price: 1.5, cache: { read: 0.075 } }, output: { price: 7.5 } } },
  },
  "gemini-3.8-flash-tts": {
    type: "speech",
    cost: {
      text: { input: { price: 1 } },
      audio: { output: { price: 18 } },
      multipliers: [
        { when: { service_tier: { equals: "flex" } }, factor: 0.1 },
        { when: { date: { lt: "2027-01-01" } }, factor: 0.5 },
      ],
    },
  },
  "gemini-3-pro-image": {
    type: "image",
    modalities: { input: ["text", "image/png"], output: ["image"] },
    cost: {
      text: { input: { price: 2 }, output: { price: 12 } },
      image: { output: { price: 120 } },
    },
  },
  "gemini-transcribe-live-1": { type: "transcription", api: { "bidi-generate-content": {} } },
  "gemini-4-live": { type: "realtime" },
};
const before = Date.UTC(2026, 11, 24);
const after = Date.UTC(2027, 0, 1);

describe("the model database", () => {
  const google = ADAPTERS.find(({ id }) => id === "google") as ServiceAdapter;
  const file = new Map<string, Record<string, unknown>>(Object.entries(DATABASE));
  const about = (id: string, now: number, said: ModelInfo = {}) =>
    withKnown({ ...said, known: readKnown(matchModels([id], file).get(id), google, before) }, now);

  it("fills in what the service leaves out", () => {
    expect(about("gemini-4-helium", before, { contextWindow: 500 })).toMatchObject({
      contextWindow: 500,
      price: { input: 1.5, output: 7.5, cacheRead: 0.075 },
      pictures: true,
      known: { shared: "google/gemini-helium" },
    });
    const own = { input: 9, output: 9 };
    expect(about("gemini-4-helium", before, { price: own }).price).toEqual(own);
    expect(about("gemini-3-pro-image", before).paint?.perPicture).toBeCloseTo(0.1344);
    expect(about("gemini-of-tomorrow", before).price).toBeUndefined();
  });

  it("ends a lower price on its day", () => {
    // Google gives 0.0045 dollars for ten seconds of this voice, and half until the year ends.
    const tenSeconds = (now: number) =>
      (about("gemini-3.8-flash-tts", now).speech?.perSecond ?? 0) * 10;
    expect(tenSeconds(before)).toBeCloseTo(0.00225, 5);
    expect(tenSeconds(after)).toBeCloseTo(0.0045, 5);
  });

  it("doesn't guess when a name could mean two models", () => {
    expect(matchModels(["gemini-4-helium", "gemini-5-helium"], file).size).toBe(0);
    expect(matchModels(["gemini-4-helium", "gemini-helium"], file).size).toBe(1);
  });

  it("knows what a model is for", () => {
    const can = (id: string) => modelCan(google, { id, info: about(id, before) });
    expect(can("gemini-4-helium")).toEqual(["text", "dictation"]);
    expect(can("gemini-3-pro-image")).toEqual(["pictures"]);
    expect(can("gemini-transcribe-live-1")).toEqual([]);
    expect(can("gemini-4-live")).toEqual([]);
  });

  it("is read for connected services only, kept, and never needed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-database-"));
    const node = createNodePlatform(dir);
    const seen: StreamFetchRequest[] = [];
    let isUp = true;
    const lists: Record<string, unknown> = {
      "generativelanguage.googleapis.com": {
        models: [
          { name: "models/gemini-4-helium", supportedGenerationMethods: ["generateContent"] },
        ],
      },
      "openrouter.ai": { data: [{ id: "google/gemini-4-helium", name: "Helium" }] },
    };
    const platform = {
      ...node,
      streamFetch: async (request: StreamFetchRequest) => {
        const { host, pathname } = new URL(request.url);
        if (host !== "models.test") return Response.json(lists[host] ?? {});
        seen.push(request);
        if (!isUp) return new Response("", { status: 503 });
        const row = DATABASE["gemini-helium"];
        return Response.json({
          models: pathname.includes("google") ? DATABASE : { "google/gemini-4-helium": row },
        });
      },
    };
    const { engine } = await setup(dir, undefined, {
      platform,
      modelDatabase: "https://models.test/v2",
    });
    const connect = async (name: string, protocol: Protocol, baseUrl: string) => {
      const { id } = await engine.request("connections.save", {
        name,
        protocol,
        baseUrl,
        usesKey: true,
        key: "secret-key",
      });
      await engine.request("connections.test", { id });
      return id;
    };
    const id = await connect("Google", "google-generative-ai", google.baseUrl);
    const first = async () => (await engine.request("models.list", { connectionId: id }))[0];
    await expect.poll(async () => (await first())?.info.price?.input).toBe(1.5);
    const tips = async (ability: Ability) =>
      (await engine.request("models.list", { connectionId: id, ability })).map(
        (row) => row.tip?.why,
      );
    expect(await tips("text")).toEqual([expect.any(String)]);
    expect(await tips("dictation")).toEqual([undefined]);
    await connect("Router", "openai-completions", "https://openrouter.ai/api/v1");
    await expect.poll(async () => (await first())?.alsoAt?.[0]?.name).toBe("Router");
    expect(seen.map(({ url }) => url)).toEqual([
      "https://models.test/v2/providers/google.json",
      "https://models.test/v2/providers/openrouter.json",
    ]);
    expect(seen.every((one) => !one.connectionId && !one.headers && !one.body)).toBe(true);

    isUp = false;
    await engine.request("connections.test", { id });
    await expect.poll(() => seen.length).toBe(3);
    expect((await first())?.info.price?.input).toBe(1.5);
  });
});

describe("what a refusal over money means", () => {
  const body = (limit_source?: string) =>
    JSON.stringify({
      error: { message: "No.", ...(limit_source && { metadata: { limit_source } }) },
    });

  it.each([
    [402, undefined, "NO_CREDIT"],
    [402, "openrouter_credits", "NO_CREDIT"],
    [402, "openrouter_in_flight_budget", "CREDIT_IN_USE"],
    [402, "openrouter_key_limit", "SPENDING_LIMIT"],
    [403, "openrouter_workspace_budget", "SPENDING_LIMIT"],
    [403, undefined, "KEY_REFUSED"],
  ] as const)("reads %i with %s as %s", (status, limit, code) => {
    expect(httpError(status, body(limit)).code).toBe(code);
  });

  it("tells a missing permission from a wrong key", () => {
    const denied = "Permission 'aiplatform.endpoints.predict' denied on resource 'x'";
    expect(httpError(403, denied).code).toBe("KEY_NOT_ALLOWED");
    expect(httpError(403, "Forbidden").code).toBe("KEY_REFUSED");
  });

  it("tells a day's limit from a short break", () => {
    const said = (message: string) =>
      httpError(429, message, JSON.stringify({ error: { message } })).code;
    expect(said("Rate limit exceeded for model m (limit: 100 requests per day on Tier 1).")).toBe(
      "DAILY_LIMIT",
    );
    expect(said("Rate limit exceeded: free-models-per-day")).toBe("DAILY_LIMIT");
    expect(said("Rate limit exceeded: 10 requests per minute")).toBe("RATE_LIMITED");
  });

  it("is told for a reply too", async () => {
    const { engine, ai } = await connected();
    const id = await tale(engine, "Mara");
    ai.next({ status: 402, body: body("openrouter_in_flight_budget") });
    expect((await say(engine, id, "Hi")).error?.code).toBe("CREDIT_IN_USE");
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
