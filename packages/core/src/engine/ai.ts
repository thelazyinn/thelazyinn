import type { Api, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import type { PlatformBridge } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import { EngineError, toEngineError } from "./errors.js";

export const PROTOCOLS = [
  "openai-completions",
  "anthropic-messages",
  "google-generative-ai",
] as const;
export type Protocol = (typeof PROTOCOLS)[number];

export type ModelRef = { connectionId: string; modelId: string };
export type Generation = {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinking?: "off" | "low" | "medium" | "high";
};

export type Connection = {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  usesKey: boolean;
};

export type ModelInfo = {
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  pictures?: boolean;
  thinking?: boolean;
  /** US dollars for a million tokens. */
  price?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
};

export type ReadyModel = {
  connection: Connection;
  model: Model<Api>;
  info: ModelInfo;
  /** Whether the size and price are known, or only a safe guess. */
  knowsSize: boolean;
  knowsPrice: boolean;
  memoryLimit: number | null;
  generation: Generation;
  sizeCorrection: number;
};

/** Services offered by name when adding a connection. Anything else goes in by address. */
export const SERVICES: readonly {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  usesKey: boolean;
}[] = [
  ["openrouter", "OpenRouter", "openai-completions", "https://openrouter.ai/api/v1", true],
  ["openai", "OpenAI", "openai-completions", "https://api.openai.com/v1", true],
  ["anthropic", "Anthropic", "anthropic-messages", "https://api.anthropic.com", true],
  [
    "google",
    "Google Gemini",
    "google-generative-ai",
    "https://generativelanguage.googleapis.com/v1beta",
    true,
  ],
  ["deepseek", "DeepSeek", "openai-completions", "https://api.deepseek.com", true],
  ["mistral", "Mistral", "openai-completions", "https://api.mistral.ai/v1", true],
  ["groq", "Groq", "openai-completions", "https://api.groq.com/openai/v1", true],
  ["together", "Together", "openai-completions", "https://api.together.xyz/v1", true],
  ["xai", "xAI", "openai-completions", "https://api.x.ai/v1", true],
  ["ollama", "Ollama", "openai-completions", "http://localhost:11434/v1", false],
  ["lmstudio", "LM Studio", "openai-completions", "http://localhost:1234/v1", false],
  ["koboldcpp", "KoboldCpp", "openai-completions", "http://localhost:5001/v1", false],
].map(([id, name, protocol, baseUrl, usesKey]) => ({
  id: id as string,
  name: name as string,
  protocol: protocol as Protocol,
  baseUrl: baseUrl as string,
  usesKey: usesKey as boolean,
}));

/** Which header carries the key, for the vault. */
export function keyHeader(protocol: Protocol): { headerName: string; headerPrefix?: string } {
  if (protocol === "anthropic-messages") return { headerName: "x-api-key" };
  if (protocol === "google-generative-ai") return { headerName: "x-goog-api-key" };
  return { headerName: "Authorization", headerPrefix: "Bearer " };
}

type CatalogModel = Model<Api> & { inputLimits?: unknown };
type Catalog = Record<string, CatalogModel>;
/** Sizes and prices from the AI library, loaded only for the service in use. */
const CATALOGS: Record<string, () => Promise<Catalog>> = {
  "api.openai.com": async () =>
    (await import("@earendil-works/pi-ai/providers/openai.models")).OPENAI_MODELS as Catalog,
  "api.anthropic.com": async () =>
    (await import("@earendil-works/pi-ai/providers/anthropic.models")).ANTHROPIC_MODELS as Catalog,
  "generativelanguage.googleapis.com": async () =>
    (await import("@earendil-works/pi-ai/providers/google.models")).GOOGLE_MODELS as Catalog,
  "api.deepseek.com": async () =>
    (await import("@earendil-works/pi-ai/providers/deepseek.models")).DEEPSEEK_MODELS as Catalog,
  "api.mistral.ai": async () =>
    (await import("@earendil-works/pi-ai/providers/mistral.models")).MISTRAL_MODELS as Catalog,
  "api.groq.com": async () =>
    (await import("@earendil-works/pi-ai/providers/groq.models")).GROQ_MODELS as Catalog,
  "api.together.xyz": async () =>
    (await import("@earendil-works/pi-ai/providers/together.models")).TOGETHER_MODELS as Catalog,
  "api.x.ai": async () =>
    (await import("@earendil-works/pi-ai/providers/xai.models")).XAI_MODELS as Catalog,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** Reads the model lists of OpenAI-like services, Anthropic and Google into one shape. */
export function readModelList(body: unknown): { id: string; info: ModelInfo }[] {
  if (!isRecord(body)) return [];
  const items = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
      : [];
  return items.filter(isRecord).flatMap((item) => {
    const raw = item.id ?? item.name;
    if (typeof raw !== "string") return [];
    const methods = item.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes("generateContent")) return [];
    const pricing = isRecord(item.pricing) ? item.pricing : {};
    const input = num(pricing.prompt);
    const output = num(pricing.completion);
    const modalities = isRecord(item.architecture) ? item.architecture.input_modalities : undefined;
    const parameters = item.supported_parameters;
    const name = item.displayName ?? item.display_name ?? (item.id ? item.name : undefined);
    const info: ModelInfo = {
      name: typeof name === "string" ? name : undefined,
      contextWindow: num(item.context_length ?? item.inputTokenLimit ?? item.context_window),
      maxTokens: num(item.outputTokenLimit),
      pictures: Array.isArray(modalities) ? modalities.includes("image") : undefined,
      thinking: Array.isArray(parameters)
        ? parameters.includes("reasoning")
        : typeof item.thinking === "boolean"
          ? item.thinking
          : undefined,
      price:
        input !== undefined && output !== undefined
          ? {
              input: input * 1e6,
              output: output * 1e6,
              cacheRead: (num(pricing.input_cache_read) ?? input) * 1e6,
              cacheWrite: (num(pricing.input_cache_write) ?? input) * 1e6,
            }
          : undefined,
    };
    return [{ id: raw.replace(/^models\//, ""), info }];
  });
}

const CONNECTION = "SELECT id, name, protocol, baseUrl, usesKey FROM connections";
type ConnectionRow = Omit<Connection, "usesKey"> & { usesKey: number };
const fromRow = (row: ConnectionRow): Connection => ({ ...row, usesKey: row.usesKey === 1 });

/** For models that never said their size. The user can correct it. */
const GUESSED_WINDOW = 32_768;
const STORED_KEY = "kept-by-the-device-layer";

/** What went wrong in one request, kept beside the AI library, which rewords errors. */
type Seen = { status?: number; error?: EngineError };

/** Connections, models and requests to AI services. Keys are added by the device layer. */
export class Ai {
  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
  ) {}

  async connections(): Promise<Connection[]> {
    return (await this.store.all<ConnectionRow>(`${CONNECTION} ORDER BY createdAt`)).map(fromRow);
  }

  async connection(id: string): Promise<Connection> {
    const row = await this.store.one<ConnectionRow>(`${CONNECTION} WHERE id = ?`, [id]);
    if (!row) throw new EngineError("NO_MODEL", "The connection doesn't exist any more");
    return fromRow(row);
  }

  /** The stand-in for `fetch` handed to the AI library. */
  private fetchFor(connection: Connection, seen: Seen, giveUp: () => void): typeof fetch {
    return async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, name) => {
        // Extra headers make browsers ask permission that many services refuse.
        if (!/^(x-stainless-|user-agent$|x-goog-api-client$)/i.test(name)) headers[name] = value;
      });
      if (!connection.usesKey) {
        delete headers[keyHeader(connection.protocol).headerName.toLowerCase()];
      }
      try {
        const response = await this.platform.streamFetch({
          url,
          connectionId: connection.usesKey ? connection.id : undefined,
          method: init?.method === "POST" ? "POST" : "GET",
          headers,
          body: typeof init?.body === "string" ? init.body : undefined,
          signal: init?.signal ?? undefined,
        });
        seen.status = response.status;
        return response;
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          seen.error = toEngineError(error);
          giveUp();
        }
        throw error;
      }
    };
  }

  async listModels(connection: Connection): Promise<{ id: string; info: ModelInfo }[]> {
    const base = connection.baseUrl.replace(/\/$/, "");
    const isAnthropic = connection.protocol === "anthropic-messages";
    const url = isAnthropic
      ? `${base}/v1/models?limit=1000`
      : connection.protocol === "google-generative-ai"
        ? `${base}/models?pageSize=1000`
        : `${base}/models`;
    // OpenRouter lists its models to anyone, so its key is checked first.
    const urls = new URL(base).hostname === "openrouter.ai" ? [`${base}/key`, url] : [url];
    let body: unknown;
    for (const address of urls) body = await this.read(connection, address);
    return readModelList(body);
  }

  private async read(connection: Connection, url: string): Promise<unknown> {
    const seen: Seen = {};
    const send = this.fetchFor(connection, seen, () => {});
    let response: Response;
    try {
      response = await send(url, {
        headers:
          connection.protocol === "anthropic-messages"
            ? {
                "anthropic-version": "2023-06-01",
                "anthropic-dangerous-direct-browser-access": "true",
              }
            : {},
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw (
        seen.error ??
        new EngineError("OFFLINE_OR_BLOCKED", "The service did not answer", { cause: error })
      );
    }
    const text = await response.text();
    if (!response.ok) throw httpError(response.status, text);
    try {
      return JSON.parse(text);
    } catch (cause) {
      throw new EngineError("PROVIDER_ERROR", "The address did not answer like an AI service", {
        cause,
      });
    }
  }

  async refreshModels(connectionId: string): Promise<number> {
    const models = await this.listModels(await this.connection(connectionId));
    const now = this.store.now();
    await this.store.batch([
      { sql: "DELETE FROM model_catalog WHERE connectionId = ?", params: [connectionId] },
      ...[...new Map(models.map((m) => [m.id, m])).values()].map((m) => ({
        sql: "INSERT INTO model_catalog (connectionId, modelId, infoJson, fetchedAt) VALUES (?, ?, ?, ?)",
        params: [connectionId, m.id, JSON.stringify(m.info), now],
      })),
    ]);
    return models.length;
  }

  /** Everything needed to call a model: what the service says, then the library, then the user. */
  async ready(ref: ModelRef): Promise<ReadyModel> {
    const connection = await this.connection(ref.connectionId);
    const key = [ref.connectionId, ref.modelId];
    const listed = await this.store.one<{ infoJson: string }>(
      "SELECT infoJson FROM model_catalog WHERE connectionId = ? AND modelId = ?",
      key,
    );
    const own = await this.store.one<{
      contextWindow: number | null;
      memoryLimit: number | null;
      inputPrice: number | null;
      outputPrice: number | null;
      generationJson: string;
      sizeCorrection: number;
    }>("SELECT * FROM model_settings WHERE connectionId = ? AND modelId = ?", key);
    const said = (listed ? JSON.parse(listed.infoJson) : {}) as ModelInfo;
    const host = new URL(connection.baseUrl).hostname;
    const known = (await CATALOGS[host]?.())?.[ref.modelId];
    const contextWindow = own?.contextWindow ?? said.contextWindow ?? known?.contextWindow;
    const price =
      own?.inputPrice != null && own.outputPrice != null
        ? { input: own.inputPrice, output: own.outputPrice }
        : (said.price ?? known?.cost);
    const info: ModelInfo = {
      name: said.name ?? known?.name,
      contextWindow,
      maxTokens: said.maxTokens ?? known?.maxTokens,
      pictures: said.pictures ?? known?.input.includes("image"),
      thinking: said.thinking ?? known?.reasoning,
      price,
    };
    const size = contextWindow ?? GUESSED_WINDOW;
    const model = {
      ...known,
      id: ref.modelId,
      name: info.name ?? ref.modelId,
      api: connection.protocol,
      provider: known?.provider ?? (host === "openrouter.ai" ? "openrouter" : "custom"),
      baseUrl: connection.baseUrl,
      reasoning: info.thinking ?? false,
      // An unknown model may see pictures, so only a clear "no" stops them.
      input: info.pictures === false ? ["text"] : ["text", "image"],
      cost: {
        input: price?.input ?? 0,
        output: price?.output ?? 0,
        cacheRead: price?.cacheRead ?? price?.input ?? 0,
        cacheWrite: price?.cacheWrite ?? price?.input ?? 0,
      },
      contextWindow: size,
      maxTokens: info.maxTokens ?? Math.min(4096, Math.floor(size / 2)),
      ...(connection.protocol === "openai-completions" &&
        host !== "api.openai.com" && {
          // Services that copy OpenAI often refuse the fields only OpenAI has.
          compat: { supportsStore: false, maxTokensField: "max_tokens", ...known?.compat },
        }),
    } as Model<Api>;
    return {
      connection,
      model,
      info,
      knowsSize: contextWindow !== undefined,
      knowsPrice: price !== undefined,
      memoryLimit: own?.memoryLimit ?? null,
      generation: JSON.parse(own?.generationJson ?? "{}") as Generation,
      sizeCorrection: own?.sizeCorrection ?? 1,
    };
  }

  /** One request. Errors come back as an `EngineError` through `explain` once the stream ends. */
  call(ready: ReadyModel, generation: Generation, signal: AbortSignal) {
    const seen: Seen = {};
    const stop = new AbortController();
    const { thinking, topP, temperature, maxTokens } = generation;
    const wantsThinking =
      thinking !== undefined && thinking !== "off" && ready.info.thinking !== false;
    const options: SimpleStreamOptions = {
      apiKey: STORED_KEY,
      fetch: this.fetchFor(ready.connection, seen, () => stop.abort()),
      signal: AbortSignal.any([signal, stop.signal]),
      maxRetries: 2,
      maxRetryDelayMs: 10_000,
      temperature,
      maxTokens,
      samplingParams: topP === undefined ? undefined : samplingFor(ready.connection.protocol, topP),
      reasoning: wantsThinking ? thinking : undefined,
    };
    return {
      options,
      stream: async (model: Model<Api>, context: TranscriptContext, given?: SimpleStreamOptions) =>
        (await streamFor(ready.connection.protocol))(
          (wantsThinking && !model.reasoning ? { ...model, reasoning: true } : model) as never,
          context,
          {
            ...given,
            ...options,
          },
        ),
      explain: (message?: string): EngineError =>
        seen.error ??
        (seen.status && seen.status >= 400
          ? httpError(seen.status, message ?? "")
          : new EngineError("PROVIDER_ERROR", "The reply failed", { providerMessage: message })),
    };
  }
}

function samplingFor(protocol: Protocol, topP: number): Record<string, unknown> {
  return protocol === "google-generative-ai" ? { topP } : { top_p: topP };
}

type StreamSimple = typeof import("@earendil-works/pi-ai/api/openai-completions").streamSimple;
async function streamFor(protocol: Protocol): Promise<StreamSimple> {
  switch (protocol) {
    case "anthropic-messages":
      return (await import("@earendil-works/pi-ai/api/anthropic-messages"))
        .streamSimple as unknown as StreamSimple;
    case "google-generative-ai":
      return (await import("@earendil-works/pi-ai/api/google-generative-ai"))
        .streamSimple as unknown as StreamSimple;
    default:
      return (await import("@earendil-works/pi-ai/api/openai-completions")).streamSimple;
  }
}

/** The readable part of an error body, without anything that looks like a key. */
export function cleanProviderText(text: string): string {
  let said = text;
  // Some services wrap one error in the text of another.
  for (let depth = 0; depth < 3; depth += 1) {
    const json = /[[{][\s\S]*[\]}]/.exec(said)?.[0];
    if (!json) break;
    try {
      let at: unknown = JSON.parse(json);
      if (Array.isArray(at)) at = at[0];
      if (isRecord(at) && "error" in at) at = at.error;
      const inner = isRecord(at) ? at.message : at;
      if (typeof inner !== "string" || inner === said) break;
      said = inner;
    } catch {
      break;
    }
  }
  return said
    .replace(/\b(sk|key|AIza|AQ|gsk|xai)[-_.][\w.-]{8,}|\bAIza[\w-]{10,}/g, "(key)")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function httpError(status: number, text: string): EngineError {
  const providerMessage = cleanProviderText(text) || undefined;
  const make = (code: ConstructorParameters<typeof EngineError>[0], message: string) =>
    new EngineError(code, message, { providerMessage, details: { status } });
  if (status === 401 || status === 403 || /api[ _]key not valid/i.test(text)) {
    return make("KEY_REFUSED", "The service refused the key");
  }
  if (status === 402) return make("NO_CREDIT", "The account has no credit left");
  if (status === 404) return make("MODEL_NOT_FOUND", "The service doesn't know this model");
  if (status === 429) {
    return /quota|credit|billing/i.test(text)
      ? make("NO_CREDIT", "The account's limit is used up")
      : make("RATE_LIMITED", "The service is asking to slow down");
  }
  return make("PROVIDER_ERROR", `The service answered with an error (${status})`);
}
