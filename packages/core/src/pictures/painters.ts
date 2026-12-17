import { classifyHost, fromBase64, type PlatformBridge, toBase64 } from "@thelazyinn/platform";
import { type Connection, httpError, type Protocol } from "../engine/ai.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { Painter, PictureRequest, PictureSize, PictureUsage } from "./types.js";

export const MAX_REFERENCES = 4;

export const PAINTER_NAMES: Partial<Record<Protocol, string>> = {
  "openai-completions": "OpenAI-style images",
  "google-generative-ai": "Gemini images",
};

export type PainterContext = {
  platform: Pick<PlatformBridge, "streamFetch">;
  connection: Connection;
  modelId: string;
  /** A reference picture, already redrawn to at most 1024 px. */
  reference(hash: string): Promise<Blob>;
};

const isGptImage = (modelId: string) => /(^|\/)gpt-image/i.test(modelId);
const isDallE3 = (modelId: string) => /(^|\/)dall-e-3/i.test(modelId);

/** How many reference pictures a model can use. */
export function referenceAllowance(protocol: Protocol, modelId: string): number {
  if (protocol === "google-generative-ai") return MAX_REFERENCES;
  if (protocol === "openai-completions" && isGptImage(modelId)) return MAX_REFERENCES;
  return 0;
}

const SIZES: Record<"gpt" | "dalle3" | "other", Record<PictureSize, [number, number]>> = {
  gpt: { square: [1024, 1024], portrait: [1024, 1536], landscape: [1536, 1024] },
  dalle3: { square: [1024, 1024], portrait: [1024, 1792], landscape: [1792, 1024] },
  other: { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832] },
};

const ASPECT: Record<PictureSize, string> = { square: "1:1", portrait: "2:3", landscape: "3:2" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const withAvoid = (request: PictureRequest) =>
  request.leaveOut.trim()
    ? `${request.prompt}\n\nAvoid: ${request.leaveOut.trim()}`
    : request.prompt;

function sniffType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
    return "image/webp";
  }
  return "image/png";
}

/** Width and height from a PNG header, when it is one. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || sniffType(bytes) !== "image/png") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const asBlob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes], { type: sniffType(bytes) });

function made(bytes: Uint8Array<ArrayBuffer>, usage?: PictureUsage) {
  return { bytes: asBlob(bytes), ...pngSize(bytes), usage };
}

async function send(
  ctx: PainterContext,
  url: string,
  headers: Record<string, string>,
  body: string | Uint8Array,
  signal: AbortSignal,
): Promise<Response> {
  let response: Response;
  try {
    response = await ctx.platform.streamFetch({
      url,
      connectionId: ctx.connection.usesKey ? ctx.connection.id : undefined,
      method: "POST",
      headers,
      body,
      bytes: true,
      signal,
    });
  } catch (error) {
    if (signal.aborted || (error as Error).name === "AbortError") throw error;
    throw toEngineError(error);
  }
  if (!response.ok) throw httpError(response.status, await response.text());
  return response;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = JSON.parse(await response.text());
    if (isRecord(body)) return body;
  } catch {
    // reported below
  }
  throw new EngineError("PROVIDER_ERROR", "The service didn't answer like a picture service");
}

/** A picture address from a service: https only, and only a public host unless the service is local. */
async function download(
  ctx: PainterContext,
  address: string,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  let url: URL;
  try {
    url = new URL(address);
  } catch (cause) {
    throw new EngineError("PROVIDER_ERROR", "The service gave a picture address that isn't valid", {
      cause,
    });
  }
  const isLocal = classifyHost(new URL(ctx.connection.baseUrl).hostname) !== "public";
  const isPublic = classifyHost(url.hostname) === "public";
  const secure = url.protocol === "https:" || (isLocal && url.protocol === "http:");
  if (!secure || (!isPublic && !isLocal)) {
    throw new EngineError(
      "INSECURE_ADDRESS",
      "The service pointed to a picture address that isn't safe to open",
    );
  }
  let response: Response;
  try {
    response = await ctx.platform.streamFetch({
      url: url.href,
      method: "GET",
      bytes: true,
      signal,
    });
  } catch (error) {
    if (signal.aborted || (error as Error).name === "AbortError") throw error;
    throw toEngineError(error);
  }
  if (!response.ok) throw httpError(response.status, await response.text());
  return new Uint8Array(await response.arrayBuffer());
}

function openAiStyle(ctx: PainterContext, maxReferences: number): Painter["paint"] {
  const { connection, modelId } = ctx;
  const base = connection.baseUrl.replace(/\/$/, "");
  const host = new URL(connection.baseUrl).hostname;
  const sizing = isGptImage(modelId) ? "gpt" : isDallE3(modelId) ? "dalle3" : "other";

  return async (request, signal) => {
    const prompt = withAvoid(request);
    const [width, height] = SIZES[sizing][request.size];
    const references = request.references.slice(0, maxReferences);
    let response: Response;
    if (references.length > 0) {
      const form = new FormData();
      form.append("model", modelId);
      form.append("prompt", prompt);
      form.append("n", "1");
      form.append("size", `${width}x${height}`);
      for (const [index, hash] of references.entries()) {
        const file = await ctx.reference(hash);
        const extension = file.type.split("/")[1] ?? "png";
        form.append("image[]", file, `reference-${index + 1}.${extension}`);
      }
      const packed = new Response(form);
      const headers: Record<string, string> = {};
      const type = packed.headers.get("content-type");
      if (type) headers["content-type"] = type;
      const body = new Uint8Array(await packed.arrayBuffer());
      response = await send(ctx, `${base}/images/edits`, headers, body, signal);
    } else {
      const body: Record<string, unknown> = { model: modelId, prompt, n: 1 };
      if (host === "api.together.xyz") {
        Object.assign(body, { width, height, response_format: "base64" });
      } else if (host === "api.x.ai") {
        body.response_format = "b64_json";
      } else {
        body.size = `${width}x${height}`;
        if (!isGptImage(modelId)) body.response_format = "b64_json";
      }
      response = await send(
        ctx,
        `${base}/images/generations`,
        { "content-type": "application/json", accept: "application/json" },
        JSON.stringify(body),
        signal,
      );
    }
    const answer = await readJson(response);
    const first = Array.isArray(answer.data) ? answer.data[0] : undefined;
    const usage = isRecord(answer.usage)
      ? {
          inputTokens: count(answer.usage.input_tokens),
          outputTokens: count(answer.usage.output_tokens),
        }
      : undefined;
    if (isRecord(first) && typeof first.b64_json === "string") {
      return made(fromBase64(first.b64_json), usage);
    }
    if (isRecord(first) && typeof first.url === "string") {
      return made(await download(ctx, first.url, signal), usage);
    }
    throw new EngineError("PROVIDER_ERROR", "The service didn't send back a picture");
  };
}

function gemini(ctx: PainterContext): Painter["paint"] {
  const base = ctx.connection.baseUrl.replace(/\/$/, "");
  const model = ctx.modelId.replace(/^models\//, "");
  return async (request, signal) => {
    const parts: unknown[] = [{ text: withAvoid(request) }];
    for (const hash of request.references.slice(0, MAX_REFERENCES)) {
      const file = await ctx.reference(hash);
      parts.push({
        inlineData: {
          mimeType: file.type || "image/png",
          data: toBase64(new Uint8Array(await file.arrayBuffer())),
        },
      });
    }
    const response = await send(
      ctx,
      `${base}/models/${model}:generateContent`,
      { "content-type": "application/json", accept: "application/json" },
      JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: ASPECT[request.size] },
        },
      }),
      signal,
    );
    const answer = await readJson(response);
    const candidate = Array.isArray(answer.candidates) ? answer.candidates[0] : undefined;
    const content = isRecord(candidate) && isRecord(candidate.content) ? candidate.content : {};
    const answered = Array.isArray(content.parts) ? content.parts.filter(isRecord) : [];
    const usage = isRecord(answer.usageMetadata)
      ? {
          inputTokens: count(answer.usageMetadata.promptTokenCount),
          outputTokens: count(answer.usageMetadata.candidatesTokenCount),
        }
      : undefined;
    for (const part of answered) {
      const inline = part.inlineData ?? part.inline_data;
      if (isRecord(inline) && typeof inline.data === "string") {
        return made(fromBase64(inline.data), usage);
      }
    }
    const said = answered.flatMap((part) => (typeof part.text === "string" ? [part.text] : []));
    const blocked = isRecord(answer.promptFeedback) ? answer.promptFeedback.blockReason : undefined;
    const reason = said.join(" ").trim() || (typeof blocked === "string" ? blocked : "");
    const finish = isRecord(candidate) ? candidate.finishReason : undefined;
    throw new EngineError("PROVIDER_ERROR", "The service didn't make a picture", {
      providerMessage:
        (reason || (typeof finish === "string" ? finish : "")).slice(0, 400) || undefined,
    });
  };
}

/** The built-in painter for one connection and model. Anthropic and anything else can't paint. */
export function bindBuiltinPainter(ctx: PainterContext): Painter {
  const { protocol } = ctx.connection;
  const name = PAINTER_NAMES[protocol];
  if (!name) throw new EngineError("NOT_SUPPORTED", "This service can't make pictures");
  const maxReferences = referenceAllowance(protocol, ctx.modelId);
  return {
    id: `builtin:${protocol}`,
    name,
    maxReferences,
    paint: protocol === "google-generative-ai" ? gemini(ctx) : openAiStyle(ctx, maxReferences),
  };
}
