import { comfyui } from "./comfyui.js";
import { abilitiesKnown } from "./database.js";
import {
  dictationForm,
  ELEVEN_LISTENERS,
  elevenDictation,
  geminiDictation,
  vertexDictation,
} from "./dictation.js";
import { isRecord } from "./http.js";
import { guessByName, readModelList, rowsOf } from "./models.js";
import { nanogpt } from "./nanogpt.js";
import { openrouter } from "./openrouter.js";
import { geminiPictures, MAX_REFERENCES, openAiPictures } from "./pictures.js";
import {
  elevenSpeech,
  geminiSpeech,
  readElevenModels,
  readGoogleModels,
  speechEndpoint,
  vertexSpeech,
} from "./speech.js";
import type { Ability, ListedModel, Protocol, ServiceAdapter } from "./types.js";

const plainList = [{ path: "/models", read: readModelList }];

const openai: ServiceAdapter = {
  id: "openai",
  name: "OpenAI",
  protocol: "openai-completions",
  baseUrl: "https://api.openai.com/v1",
  usesKey: true,
  keyPage: "https://platform.openai.com/api-keys",
  lists: plainList,
  guess: (modelId) => (/audio|davinci|babbage/.test(modelId) ? [] : guessByName(modelId)),
  database: { id: "openai" },
  hasText: true,
  pictures: openAiPictures({}),
};

const google: ServiceAdapter = {
  id: "google",
  name: "Google Gemini",
  protocol: "google-generative-ai",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  usesKey: true,
  keyPage: "https://aistudio.google.com/app/apikey",
  lists: [{ path: "/models?pageSize=1000", read: readGoogleModels }],
  guess: (modelId) => {
    const can = guessByName(modelId);
    return can.includes("text") && /^gemini-/.test(modelId) ? [...can, "dictation"] : can;
  },
  hasText: true,
  database: { id: "google", soundTokens: 25, pictureTokens: 1120 },
  pictures: geminiPictures,
  speech: geminiSpeech,
  dictation: geminiDictation,
};

/** Google's service for companies. It has the same models, and no number of requests for a day. */
const vertex: ServiceAdapter = {
  ...google,
  id: "google-vertex",
  name: "Google Vertex AI",
  baseUrl: "https://aiplatform.googleapis.com/v1/publishers/google",
  hosts: ["aiplatform.us.rep.googleapis.com", "aiplatform.eu.rep.googleapis.com"],
  keyPage: "https://console.cloud.google.com/apis/credentials",
  // Counting is free, and refused with a key that doesn't work here.
  keyCheck: {
    path: "/models/gemini-3.8-flash:countTokens",
    body: { contents: [{ role: "user", parts: [{ text: "Hello" }] }] },
  },
  lists: [],
  unlisted: {
    models: ["gemini-helium", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"],
    takes: /^gemini-(?!embedding)/,
  },
  database: { id: "google-vertex", soundTokens: 25, pictureTokens: 1120 },
  speech: vertexSpeech,
  dictation: vertexDictation,
};

const anthropic: ServiceAdapter = {
  id: "anthropic",
  name: "Anthropic",
  protocol: "anthropic-messages",
  baseUrl: "https://api.anthropic.com",
  usesKey: true,
  keyPage: "https://console.anthropic.com/settings/keys",
  lists: [{ path: "/v1/models?limit=1000", read: readModelList }],
  guess: () => ["text"],
  database: { id: "anthropic" },
  hasText: true,
};

const TOGETHER_KINDS: Record<string, Ability[]> = {
  chat: ["text"],
  language: ["text"],
  code: ["text"],
  image: ["pictures"],
  audio: ["speech"],
  transcribe: ["dictation"],
};

const together: ServiceAdapter = {
  id: "together",
  name: "Together",
  protocol: "openai-completions",
  baseUrl: "https://api.together.xyz/v1",
  hosts: ["api.together.ai"],
  usesKey: true,
  keyPage: "https://api.together.ai/settings/api-keys",
  lists: [
    {
      path: "/models",
      read: (body): ListedModel[] => {
        const kinds = new Map(rowsOf(body).map((row) => [row.id, String(row.type ?? "")]));
        return readModelList(body).map(({ id, info }) => {
          const kind = kinds.get(id);
          return { id, info: { ...info, ...(kind && { can: TOGETHER_KINDS[kind] ?? [] }) } };
        });
      },
    },
  ],
  guess: guessByName,
  hasText: true,
  database: { id: "togetherai" },
  pictures: openAiPictures({
    fields: (width, height) => ({ width, height, response_format: "base64" }),
  }),
};

const xai: ServiceAdapter = {
  id: "xai",
  name: "xAI",
  protocol: "openai-completions",
  baseUrl: "https://api.x.ai/v1",
  usesKey: true,
  keyPage: "https://console.x.ai",
  lists: plainList,
  guess: guessByName,
  hasText: true,
  database: { id: "xai" },
  pictures: openAiPictures({ fields: () => ({ response_format: "b64_json" }) }),
};

const mistral: ServiceAdapter = {
  id: "mistral",
  name: "Mistral",
  protocol: "openai-completions",
  baseUrl: "https://api.mistral.ai/v1",
  usesKey: true,
  keyPage: "https://console.mistral.ai/api-keys",
  lists: [
    {
      path: "/models",
      read: (body) =>
        readModelList(
          rowsOf(body).filter(
            (row) => !isRecord(row.capabilities) || row.capabilities.completion_chat !== false,
          ),
        ),
    },
  ],
  guess: guessByName,
  database: { id: "mistral" },
  hasText: true,
};

/** Services that only write, all in OpenAI's way. */
const writers = [
  ["deepseek", "DeepSeek", "https://api.deepseek.com", "https://platform.deepseek.com/api_keys"],
  ["groq", "Groq", "https://api.groq.com/openai/v1", "https://console.groq.com/keys"],
].map(
  ([id, name, baseUrl, keyPage]): ServiceAdapter => ({
    id: id as string,
    name: name as string,
    protocol: "openai-completions",
    baseUrl: baseUrl as string,
    usesKey: true,
    keyPage,
    lists: plainList,
    guess: guessByName,
    database: { id: id as string },
    hasText: true,
  }),
);

const locals = [
  ["ollama", "Ollama", "http://localhost:11434/v1"],
  ["lmstudio", "LM Studio", "http://localhost:1234/v1"],
  ["koboldcpp", "KoboldCpp", "http://localhost:5001/v1"],
].map(
  ([id, name, baseUrl]): ServiceAdapter => ({
    id: id as string,
    name: name as string,
    protocol: "openai-completions",
    baseUrl: baseUrl as string,
    usesKey: false,
    isLocal: true,
    lists: plainList,
    guess: guessByName,
    hasText: true,
  }),
);

const readElevenLists = (body: unknown): ListedModel[] => {
  const voices = readElevenModels(body);
  return voices.length > 0 ? [...voices, ...ELEVEN_LISTENERS] : [];
};

const elevenlabs: ServiceAdapter = {
  id: "elevenlabs",
  name: "ElevenLabs",
  protocol: "openai-completions",
  baseUrl: "https://api.elevenlabs.io/v1",
  usesKey: true,
  keyHeader: "xi-api-key",
  keyPage: "https://elevenlabs.io/app/settings/api-keys",
  isUntried: true,
  lists: [{ path: "/models", read: readElevenLists }],
  guess: () => ["speech"],
  database: { id: "elevenlabs" },
  hasText: false,
  speech: elevenSpeech,
  dictation: elevenDictation,
};

/** In the order they are offered. */
export const ADAPTERS: readonly ServiceAdapter[] = [
  openrouter,
  nanogpt,
  openai,
  anthropic,
  google,
  vertex,
  ...writers,
  mistral,
  together,
  xai,
  elevenlabs,
  ...locals,
  comfyui,
];

export const CUSTOM = "custom";

/** A server the app has no adapter for, which copies one of the three big services. */
const custom: Record<Protocol, ServiceAdapter> = {
  // Nothing says what an unknown server's models are for, so a name that tells nothing fits all.
  "openai-completions": {
    ...openai,
    pictures: openAiPictures({
      asksKind: true,
      references: (_, __, { kind }) => (kind === "instructions" ? MAX_REFERENCES : 0),
    }),
    speech: speechEndpoint({}),
    dictation: dictationForm({ takesPrompt: true }),
    guess: (modelId) => {
      const can = guessByName(modelId);
      return can.includes("text") ? ["text", "pictures", "speech", "dictation"] : can;
    },
  },
  "google-generative-ai": google,
  "anthropic-messages": anthropic,
};

const hostOf = (address: string): string | undefined => {
  try {
    return new URL(address).host.toLowerCase();
  } catch {
    return undefined;
  }
};

function isHome(adapter: ServiceAdapter, address: string): boolean {
  const host = hostOf(address);
  return (
    host !== undefined &&
    (host === hostOf(adapter.baseUrl) || (adapter.hosts?.includes(host) ?? false))
  );
}

/**
 * Which service a connection is for. The address decides over a saved name, since an older version
 * of the app can change the address and doesn't know about the name.
 */
export function serviceOf(connection: {
  service?: string;
  baseUrl: string;
  protocol: Protocol;
}): string {
  const { service, baseUrl, protocol } = connection;
  if (service === CUSTOM) return CUSTOM;
  const fits = ADAPTERS.filter((adapter) => adapter.protocol === protocol);
  const home = fits.find((adapter) => isHome(adapter, baseUrl));
  const named = fits.find((adapter) => adapter.id === service);
  if (named?.isLocal && (!home || home.isLocal)) return named.id;
  return home?.id ?? CUSTOM;
}

export function adapterFor(connection: {
  service?: string;
  baseUrl: string;
  protocol: Protocol;
}): ServiceAdapter {
  const id = serviceOf(connection);
  const found = ADAPTERS.find((adapter) => adapter.id === id);
  if (found) return found;
  return {
    ...custom[connection.protocol],
    id: CUSTOM,
    name: "Custom address",
    database: undefined,
  };
}

/** What the app can do with a service, which follows from the jobs its adapter has. */
export function abilitiesOf(adapter: ServiceAdapter): Ability[] {
  return [
    ...(adapter.hasText ? (["text"] as const) : []),
    ...(adapter.pictures ? (["pictures"] as const) : []),
    ...(adapter.speech ? (["speech"] as const) : []),
    ...(adapter.dictation ? (["dictation"] as const) : []),
    ...(adapter.decisions ? (["decisions"] as const) : []),
  ];
}

/** What a model can be used for in this app. */
export function modelCan(adapter: ServiceAdapter, model: ListedModel): Ability[] {
  const can = model.info.can ?? abilitiesKnown(model, adapter.guess(model.id));
  return abilitiesOf(adapter).filter((ability) => can.includes(ability));
}
