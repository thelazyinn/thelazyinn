import { fromBase64, toBase64 } from "@thelazyinn/platform";
import { EngineError } from "../engine/errors.js";
import { addressed, isTagKind } from "../pictures/styles.js";
import { baseOf, download, isRecord, num, sendForm, sendJson } from "./http.js";
import type {
  PaintContext,
  Painted,
  PaintInfo,
  PictureJob,
  PictureRequest,
  PictureSize,
} from "./types.js";

/** The most the app sends, whatever a service takes. */
export const MAX_REFERENCES = 4;

export const RATIOS: Record<PictureSize, string> = {
  square: "1:1",
  portrait: "2:3",
  landscape: "3:2",
};

const isGptImage = (modelId: string) => /(^|\/)(gpt|chatgpt)-image/i.test(modelId);
const isDallE3 = (modelId: string) => /(^|\/)dall-e-3/i.test(modelId);

const SIZES: Record<"gpt" | "dalle3" | "other", Record<PictureSize, [number, number]>> = {
  gpt: { square: [1024, 1024], portrait: [1024, 1536], landscape: [1536, 1024] },
  dalle3: { square: [1024, 1024], portrait: [1024, 1792], landscape: [1792, 1024] },
  other: { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832] },
};

/** The whole text for a service without a field of its own for what to leave out. */
export function wordsFor(ctx: PaintContext, request: PictureRequest): string {
  const { kind } = ctx.options;
  const prompt = addressed(kind, request);
  const leaveOut = request.leaveOut.trim();
  return leaveOut && !isTagKind(kind) ? `${prompt}\n\nAvoid: ${leaveOut}` : prompt;
}

function sniffType(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
    return "image/webp";
  }
  return "image/png";
}

/** Width and height from a PNG header, when it is one. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export const painted = (bytes: Uint8Array<ArrayBuffer>, usage?: Painted["usage"]): Painted => ({
  bytes: new Blob([bytes], { type: sniffType(bytes) }),
  ...pngSize(bytes),
  usage,
});

/** The first picture in an answer shaped like OpenAI's, which most services copy. */
async function firstPicture(ctx: PaintContext, answer: Record<string, unknown>): Promise<Painted> {
  const first = Array.isArray(answer.data) ? answer.data[0] : undefined;
  const told = isRecord(answer.usage) ? answer.usage : {};
  const usage = {
    inputTokens: num(told.input_tokens ?? told.prompt_tokens),
    outputTokens: num(told.output_tokens ?? told.completion_tokens),
    costUsd: num(told.cost ?? answer.cost),
  };
  if (isRecord(first) && typeof first.b64_json === "string") {
    return painted(fromBase64(first.b64_json), usage);
  }
  if (isRecord(first) && typeof first.url === "string") {
    const inline = /^data:[^,]*;base64,(.*)$/s.exec(first.url)?.[1];
    return painted(inline ? fromBase64(inline) : await download(ctx, first.url), usage);
  }
  throw new EngineError("PROVIDER_ERROR", "The service didn't send back a picture");
}

async function dataUrl(file: Blob): Promise<string> {
  return `data:${file.type || "image/png"};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`;
}

/** The `/images/generations` and `/images/edits` addresses OpenAI made and others copied. */
export function openAiPictures(more: {
  references?: PictureJob["references"];
  asksKind?: boolean;
  /** How the service wants the size and the answer. OpenAI's way when left out. */
  fields?: (width: number, height: number) => Record<string, unknown>;
}): PictureJob {
  const references =
    more.references ?? ((modelId: string) => (isGptImage(modelId) ? MAX_REFERENCES : 0));
  return {
    references,
    ...(more.asksKind && { asksKind: true }),
    async paint(ctx, request) {
      const { modelId } = ctx;
      const sizing = isGptImage(modelId) ? "gpt" : isDallE3(modelId) ? "dalle3" : "other";
      const [width, height] = (ctx.options.sizes ?? SIZES[sizing])[request.size];
      const hasTags = isTagKind(ctx.options.kind);
      const prompt = wordsFor(ctx, request);
      if (request.references.length > 0) {
        const form = new FormData();
        form.append("model", modelId);
        form.append("prompt", prompt);
        form.append("n", "1");
        form.append("size", `${width}x${height}`);
        for (const [index, hash] of request.references.entries()) {
          const file = await ctx.reference(hash);
          const extension = file.type.split("/")[1] ?? "png";
          form.append("image[]", file, `reference-${index + 1}.${extension}`);
        }
        return firstPicture(ctx, await sendForm(ctx, `${baseOf(ctx)}/images/edits`, form));
      }
      const fields = more.fields?.(width, height) ?? {
        size: `${width}x${height}`,
        ...(!isGptImage(modelId) && { response_format: "b64_json" }),
      };
      const body = {
        model: modelId,
        prompt,
        ...(hasTags && request.leaveOut && { negative_prompt: request.leaveOut }),
        n: 1,
        ...fields,
      };
      return firstPicture(ctx, await sendJson(ctx, `${baseOf(ctx)}/images/generations`, body));
    },
  };
}

const NAMED_SHAPES: Record<PictureSize, RegExp> = {
  square: /^square/,
  portrait: /^portrait/,
  landscape: /^landscape/,
};

/** The offered size nearest to the wanted shape, and among those the one nearest to a megapixel. */
export function nearestSize(sizes: readonly string[], size: PictureSize): string | undefined {
  const [w, h] = RATIOS[size].split(":").map(Number) as [number, number];
  const wanted = Math.log(w / h);
  const measured = sizes.flatMap((name) => {
    const found = /^(\d+(?:\.\d+)?)\s*([x*:])\s*(\d+(?:\.\d+)?)$/i.exec(name);
    if (!found) return [];
    const [width, height] = [Number(found[1]), Number(found[3])];
    if (!width || !height) return [];
    const shape = Math.abs(Math.log(width / height) - wanted);
    const area = found[2] === ":" ? 0 : Math.abs(Math.log((width * height) / (1024 * 1024)));
    return [{ name, shape, area }];
  });
  measured.sort((a, b) =>
    Math.abs(a.shape - b.shape) > 0.02 ? a.shape - b.shape : a.area - b.area,
  );
  return (
    measured[0]?.name ??
    sizes.find((name) => NAMED_SHAPES[size].test(name)) ??
    sizes.find((name) => /^1k$/i.test(name))
  );
}

/** The `/images` address of OpenRouter and NanoGPT, which take references as addresses. */
export const imagesEndpoint: PictureJob = {
  references: (_, info) => Math.min(info.paint?.references ?? 0, MAX_REFERENCES),
  async paint(ctx, request) {
    const { ratios, sizes, editModel }: Partial<PaintInfo> = ctx.info.paint ?? {};
    const files = await Promise.all(request.references.map((hash) => ctx.reference(hash)));
    const urls = await Promise.all(files.map(dataUrl));
    const ratio = ratios ? nearestSize(ratios, request.size) : undefined;
    const resolution = sizes
      ? ratio
        ? sizes.find((name) => /^1k$/i.test(name))
        : nearestSize(sizes, request.size)
      : undefined;
    const body = {
      model: urls.length > 0 && editModel ? editModel : ctx.modelId,
      prompt: wordsFor(ctx, request),
      n: 1,
      ...(ratio && { aspect_ratio: ratio }),
      ...(resolution && { resolution }),
      ...(urls.length > 0 && {
        input_references: urls.map((url) => ({ type: "image_url", image_url: { url } })),
      }),
    };
    return firstPicture(ctx, await sendJson(ctx, `${baseOf(ctx)}/images`, body));
  },
};

export const geminiPictures: PictureJob = {
  references: () => MAX_REFERENCES,
  async paint(ctx, request) {
    const parts: unknown[] = [{ text: wordsFor(ctx, request) }];
    for (const hash of request.references) {
      const file = await ctx.reference(hash);
      const data = toBase64(new Uint8Array(await file.arrayBuffer()));
      parts.push({ inlineData: { mimeType: file.type || "image/png", data } });
    }
    const model = ctx.modelId.replace(/^models\//, "");
    const answer = await sendJson(ctx, `${baseOf(ctx)}/models/${model}:generateContent`, {
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
        imageConfig: { aspectRatio: RATIOS[request.size] },
      },
    });
    const candidate = Array.isArray(answer.candidates) ? answer.candidates[0] : undefined;
    const content = isRecord(candidate) && isRecord(candidate.content) ? candidate.content : {};
    const answered = Array.isArray(content.parts) ? content.parts.filter(isRecord) : [];
    const told = isRecord(answer.usageMetadata) ? answer.usageMetadata : {};
    const usage = {
      inputTokens: num(told.promptTokenCount),
      outputTokens: num(told.candidatesTokenCount),
    };
    for (const part of answered) {
      const inline = part.inlineData ?? part.inline_data;
      if (isRecord(inline) && typeof inline.data === "string") {
        return painted(fromBase64(inline.data), usage);
      }
    }
    const said = answered.flatMap((part) => (typeof part.text === "string" ? [part.text] : []));
    const blocked = isRecord(answer.promptFeedback) ? answer.promptFeedback.blockReason : undefined;
    const finish = isRecord(candidate) ? candidate.finishReason : undefined;
    const reason = [said.join(" ").trim(), blocked, finish].find(
      (one): one is string => typeof one === "string" && one !== "",
    );
    throw new EngineError("PROVIDER_ERROR", "The service didn't make a picture", {
      providerMessage: reason?.slice(0, 400),
    });
  },
};
