import type { Api, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import type { PlatformBridge } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import { adapterFor, modelCan, serviceOf } from "../services/adapters.js";
import { cleanProviderText, httpError } from "../services/http.js";
import { joinModels } from "../services/models.js";
import {
  type Ability,
  type Connection,
  type ListedModel,
  type ModelInfo,
  PROTOCOLS,
  type Protocol,
  type ServiceAdapter,
} from "../services/types.js";
import { EngineError, toEngineError } from "./errors.js";

export { type Connection, cleanProviderText, httpError, PROTOCOLS, type Protocol };

export type ModelRef = { connectionId: string; modelId: string };
export type Generation = {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinking?: "off" | "low" | "medium" | "high";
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

/** Which header carries the key, for the vault. */
export function keyHeader(connection: { service?: string; baseUrl: string; protocol: Protocol }): {
  headerName: string;
  headerPrefix?: string;
} {
  const { protocol } = connection;
  const own = adapterFor(connection).keyHeader;
  if (own) return { headerName: own };
  if (protocol === "anthropic-messages") return { headerName: "x-api-key" };
  if (protocol === "google-generative-ai") return { headerName: "x-goog-api-key" };
  return { headerName: "Authorization", headerPrefix: "Bearer " };
}

type CatalogModel = Model<Api> & { inputLimits?: unknown };
type Catalog = Record<string, CatalogModel>;
/** Sizes and prices from the AI library, loaded only for the service in use. */
const CATALOGS: Record<string, () => Promise<Catalog>> = {
  openai: async () =>
    (await import("@earendil-works/pi-ai/providers/openai.models")).OPENAI_MODELS as Catalog,
  anthropic: async () =>
    (await import("@earendil-works/pi-ai/providers/anthropic.models")).ANTHROPIC_MODELS as Catalog,
  google: async () =>
    (await import("@earendil-works/pi-ai/providers/google.models")).GOOGLE_MODELS as Catalog,
  deepseek: async () =>
    (await import("@earendil-works/pi-ai/providers/deepseek.models")).DEEPSEEK_MODELS as Catalog,
  mistral: async () =>
    (await import("@earendil-works/pi-ai/providers/mistral.models")).MISTRAL_MODELS as Catalog,
  groq: async () =>
    (await import("@earendil-works/pi-ai/providers/groq.models")).GROQ_MODELS as Catalog,
  together: async () =>
    (await import("@earendil-works/pi-ai/providers/together.models")).TOGETHER_MODELS as Catalog,
  xai: async () =>
    (await import("@earendil-works/pi-ai/providers/xai.models")).XAI_MODELS as Catalog,
};

const CONNECTION = "SELECT id, name, service, protocol, baseUrl, usesKey FROM connections";
type ConnectionRow = Omit<Connection, "usesKey"> & { usesKey: number };
const fromRow = (row: ConnectionRow): Connection => ({
  ...row,
  service: serviceOf(row),
  usesKey: row.usesKey === 1,
});

/** For models that never said their size. The user can correct it. */
const GUESSED_WINDOW = 32_768;
const STORED_KEY = "kept-by-the-device-layer";

/** What went wrong in one request, kept beside the AI library, which rewords errors. */
type Seen = { status?: number; error?: EngineError };

/** Connections, models and requests to AI services. Keys are added by the device layer. */
export class Ai {
  constructor(
    private readonly store: Store,
    readonly platform: PlatformBridge,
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
        delete headers[keyHeader(connection).headerName.toLowerCase()];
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

  async listModels(connection: Connection): Promise<ListedModel[]> {
    const base = connection.baseUrl.replace(/\/+$/, "");
    const adapter = adapterFor(connection);
    if (adapter.keyCheck) await this.read(connection, `${base}${adapter.keyCheck}`);
    const lists = await Promise.allSettled(
      adapter.lists.map(async ({ path, read }) => read(await this.read(connection, base + path))),
    );
    const [main] = lists;
    if (main?.status === "rejected") throw main.reason;
    const found = lists.flatMap((list) => (list.status === "fulfilled" ? [list.value] : []));
    // One list that is down must not take the others with it, so its models stay as they were.
    if (found.length < lists.length) found.push(await this.models(connection.id));
    return joinModels(found);
  }

  /** The models the service listed last time, only those that can do the job when one is named. */
  async models(connectionId: string, ability?: Ability): Promise<ListedModel[]> {
    const adapter = adapterFor(await this.connection(connectionId));
    const rows = await this.store.all<{ modelId: string; infoJson: string }>(
      "SELECT modelId, infoJson FROM model_catalog WHERE connectionId = ? ORDER BY modelId COLLATE NOCASE",
      [connectionId],
    );
    const known = await CATALOGS[adapter.id]?.();
    const models = rows.map(({ modelId, infoJson }) => {
      const info = this.priced(adapter, modelId, JSON.parse(infoJson) as ModelInfo);
      const cost = known?.[modelId]?.cost;
      return { id: modelId, info: cost && !info.price ? { ...info, price: cost } : info };
    });
    return ability ? models.filter((model) => modelCan(adapter, model).includes(ability)) : models;
  }

  /** One model as the service listed it, with the adapter that can use it. */
  async listed(
    ref: ModelRef,
  ): Promise<{ connection: Connection; adapter: ServiceAdapter; info: ModelInfo }> {
    const connection = await this.connection(ref.connectionId);
    const row = await this.store.one<{ infoJson: string }>(
      "SELECT infoJson FROM model_catalog WHERE connectionId = ? AND modelId = ?",
      [ref.connectionId, ref.modelId],
    );
    const adapter = adapterFor(connection);
    const said = (row ? JSON.parse(row.infoJson) : {}) as ModelInfo;
    return { connection, adapter, info: this.priced(adapter, ref.modelId, said) };
  }

  private priced(adapter: ServiceAdapter, modelId: string, said: ModelInfo): ModelInfo {
    const { price, speech, paint } = adapter.prices?.(modelId, this.store.now()) ?? {};
    return {
      ...said,
      ...(price && !said.price && { price }),
      ...(speech && { speech: { ...speech, ...said.speech } }),
      ...(paint && { paint: { ...paint, ...said.paint } }),
    };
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
      ...models.map((m) => ({
        sql: "INSERT INTO model_catalog (connectionId, modelId, infoJson, fetchedAt) VALUES (?, ?, ?, ?)",
        params: [connectionId, m.id, JSON.stringify(m.info), now],
      })),
    ]);
    return models.length;
  }

  /** Everything needed to call a model: what the service says, then the library, then the user. */
  async ready(ref: ModelRef): Promise<ReadyModel> {
    const { connection, adapter, info: said } = await this.listed(ref);
    const key = [ref.connectionId, ref.modelId];
    const own = await this.store.one<{
      contextWindow: number | null;
      memoryLimit: number | null;
      inputPrice: number | null;
      outputPrice: number | null;
      generationJson: string;
      sizeCorrection: number;
    }>("SELECT * FROM model_settings WHERE connectionId = ? AND modelId = ?", key);
    const known = (await CATALOGS[adapter.id]?.())?.[ref.modelId];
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
      provider: known?.provider ?? (adapter.id === "openrouter" ? "openrouter" : "custom"),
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
        adapter.id !== "openai" && {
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
