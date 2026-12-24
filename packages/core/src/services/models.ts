import { isRecord, num, texts } from "./http.js";
import type { Ability, ListedModel, ModelInfo } from "./types.js";

/** The rows of a list, however the service wraps them. */
export function rowsOf(body: unknown): Record<string, unknown>[] {
  const found = Array.isArray(body)
    ? body
    : isRecord(body)
      ? [body.data, body.models].find(Array.isArray)
      : undefined;
  return (found ?? []).filter(isRecord);
}

/** `perToken` is for services that give prices for one token and not for a million. */
export function priceOf(pricing: unknown, perToken = true): ModelInfo["price"] | undefined {
  if (!isRecord(pricing)) return undefined;
  const input = num(pricing.prompt);
  const output = num(pricing.completion);
  if (input === undefined || output === undefined) return undefined;
  const scale = perToken ? 1e6 : 1;
  return {
    input: input * scale,
    output: output * scale,
    cacheRead: (num(pricing.input_cache_read) ?? input) * scale,
    cacheWrite: (num(pricing.input_cache_write) ?? input) * scale,
  };
}

/** Reads the model lists of OpenAI-like services, Anthropic and Google into one shape. */
export function readModelList(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((item) => {
    const raw = item.id ?? item.name;
    if (typeof raw !== "string") return [];
    const methods = item.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes("generateContent")) return [];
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
      price: priceOf(item.pricing),
    };
    return [{ id: raw.replace(/^models\//, ""), info }];
  });
}

/** What a model does, going by its name. */
export function guessByName(modelId: string): Ability[] {
  const name = modelId.toLowerCase();
  if (/embed|rerank|moderation|realtime|(^|[-/])(sora|veo|lyria|aqa)\b/.test(name)) return [];
  if (/whisper|transcri|(^|[-_/])(stt|asr)\b/.test(name)) return ["dictation"];
  if (/(^|[-_/])tts\b|orpheus|kokoro|native-audio/.test(name)) return ["speech"];
  if (/image|imagine|dall-?e|flux|stable-?diffusion|sdxl|\bsd-?3/.test(name)) return ["pictures"];
  return ["text"];
}

/** One entry for each model, with everything the lists said about it. */
export function joinModels(lists: readonly ListedModel[][]): ListedModel[] {
  const found = new Map<string, ListedModel>();
  for (const model of lists.flat()) {
    const had = found.get(model.id);
    if (!had) {
      found.set(model.id, model);
      continue;
    }
    const can = [...new Set([...(had.info.can ?? []), ...(model.info.can ?? [])])];
    const speech = { ...model.info.speech, ...had.info.speech };
    const told = Object.fromEntries(
      Object.entries(model.info).filter(([, value]) => value !== undefined),
    );
    found.set(model.id, {
      id: model.id,
      info: {
        ...told,
        ...stripped(had.info),
        ...(can.length > 0 && { can }),
        ...(Object.keys(speech).length > 0 && { speech }),
      },
    });
  }
  return [...found.values()];
}

const stripped = (info: ModelInfo): ModelInfo =>
  Object.fromEntries(Object.entries(info).filter(([, value]) => value !== undefined));

export const outputsOf = (item: Record<string, unknown>): string[] =>
  isRecord(item.architecture) ? texts(item.architecture.output_modalities) : [];

export const inputsOf = (item: Record<string, unknown>): string[] =>
  isRecord(item.architecture) ? texts(item.architecture.input_modalities) : [];
