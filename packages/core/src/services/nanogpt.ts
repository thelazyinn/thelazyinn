import { decisionsEndpoint, readDecisions } from "./decisions.js";
import { dictationForm } from "./dictation.js";
import { isRecord, num, texts } from "./http.js";
import { guessByName, inputsOf, priceOf, readModelList, rowsOf } from "./models.js";
import { imagesEndpoint } from "./pictures.js";
import { speechEndpoint } from "./speech.js";
import type { ListedModel, ModelInfo, ServiceAdapter } from "./types.js";

/** Tools that only change a picture they are given. The list doesn't tell them apart. */
const NEEDS_A_PICTURE =
  /image-to-image|upscal|image-sr|(^|[-/])(edit|sam-?3|depth|remove|removal|inpaint|outpaint|vectorize|relight|restore|enhance|swap|try-?on)([-/.]|$)/i;

/** Prices are for a million tokens here, except the one for text the service still remembers. */
function readPrice(pricing: unknown): ModelInfo["price"] {
  const price = priceOf(pricing, false);
  const cached = isRecord(pricing) ? num(pricing.cacheReadInputPer1kTokens) : undefined;
  return price && cached !== undefined ? { ...price, cacheRead: cached * 1000 } : price;
}

function readText(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (row.available === false) return [];
    const [model] = readModelList([row]);
    if (!model) return [];
    const can = isRecord(row.capabilities) ? row.capabilities : {};
    return [
      {
        id: model.id,
        info: {
          ...model.info,
          can: ["text" as const],
          maxTokens: num(row.max_output_tokens),
          pictures: typeof can.vision === "boolean" ? can.vision : model.info.pictures,
          thinking: typeof can.reasoning === "boolean" ? can.reasoning : model.info.thinking,
          price: readPrice(row.pricing),
        },
      },
    ];
  });
}

/** Many models come as a pair, one for words and one that also takes pictures. */
const PAIRED = /\/text-to-image$/i;

function readPictures(body: unknown): ListedModel[] {
  const all = new Map(rowsOf(body).map((row) => [row.id, row]));
  return rowsOf(body).flatMap((row) => {
    if (typeof row.id !== "string" || row.available === false) return [];
    if (!inputsOf(row).includes("text") || NEEDS_A_PICTURE.test(row.id)) return [];
    const takes = isRecord(row.supported_parameters) ? row.supported_parameters : {};
    const editModel = PAIRED.test(row.id)
      ? ["edit", "image-to-image"]
          .map((end) => String(row.id).replace(PAIRED, `/${end}`))
          .find((id) => all.has(id) && all.get(id)?.available !== false)
      : undefined;
    const pair = editModel ? all.get(editModel)?.supported_parameters : undefined;
    const pictures = num((isRecord(pair) ? pair : takes).max_input_images);
    const pricing =
      isRecord(row.pricing) && isRecord(row.pricing.per_image) ? row.pricing.per_image : {};
    const prices = Object.values(pricing).flatMap((price) => num(price) ?? []);
    return [
      {
        id: row.id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["pictures" as const],
          paint: {
            references: pictures ?? (editModel ? 1 : 0),
            editModel,
            ratios: Array.isArray(takes.aspect_ratio) ? texts(takes.aspect_ratio) : undefined,
            sizes: Array.isArray(takes.resolutions) ? texts(takes.resolutions) : undefined,
            perPicture: prices.length > 0 ? Math.min(...prices) : undefined,
          },
        },
      },
    ];
  });
}

/** The list also holds music, sound effects and tools that change a recording. */
const NOT_A_READER =
  /music|sfx|sound-?effects|voice-(design|changer)|vocal|dubbing|isolat|clean-audio|video|audio-to-audio/i;
/** The models its documentation names; the others send the sound once all of it is made. */
const STREAMS = /^(tts-1|tts-1-hd|gpt-4o-mini-tts.*|elevenlabs-(turbo-v2\.5|v3))$/i;

function readSpeech(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (typeof row.id !== "string" || row.available === false) return [];
    const takes = isRecord(row.supported_parameters) ? row.supported_parameters : {};
    const voices = texts(takes.voices);
    const pricing = isRecord(row.pricing) ? row.pricing : {};
    const thousand = num(pricing.per_thousand_chars) ?? num(pricing.per_thousand_utf8_bytes);
    if (NOT_A_READER.test(row.id) || (voices.length === 0 && !thousand)) return [];
    const isOpenAi = /^(gpt-|tts-1)/.test(row.id);
    const isGemini = /gemini/i.test(row.id);
    return [
      {
        id: row.id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["speech" as const],
          speech: {
            voices,
            formats: [isOpenAi ? "pcm" : isGemini ? "wav" : "mp3"],
            maxCharacters: num(takes.max_chars),
            speed: isGemini ? undefined : { min: 0.5, max: 2 },
            takesDirection: /gpt-4o-mini-tts|gemini-3\.[89]/i.test(row.id),
            streams: STREAMS.test(row.id),
            perCharacter: thousand === undefined ? undefined : thousand / 1000,
          },
        },
      },
    ];
  });
}

/** The list also holds tools that copy a voice, and one model that answers minutes later. */
const NOT_A_LISTENER = /clone|with-video|^elevenlabs-stt$/i;

function readDictation(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (typeof row.id !== "string" || row.available === false) return [];
    if (NOT_A_LISTENER.test(row.id)) return [];
    const pricing = isRecord(row.pricing) ? row.pricing : {};
    const minute = num(pricing.per_minute);
    return [
      {
        id: row.id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["dictation" as const],
          dictation: {
            perSecond: minute === undefined ? undefined : minute / 60,
            leastSeconds: num(pricing.minimum_billable_seconds),
          },
        },
      },
    ];
  });
}

export const nanogpt: ServiceAdapter = {
  id: "nanogpt",
  name: "NanoGPT",
  protocol: "openai-completions",
  baseUrl: "https://api.nano-gpt.com/api/v1",
  hosts: ["nano-gpt.com"],
  usesKey: true,
  keyPage: "https://nano-gpt.com/api",
  keyCheck: "/usage",
  lists: [
    { path: "/models?detailed=true", read: readText },
    { path: "/images/models", read: readPictures },
    { path: "/audio-models?type=tts", read: readSpeech },
    { path: "/audio-models?type=stt", read: readDictation },
    {
      path: "/decision-models",
      read: readDecisions((row) => ({ price: readPrice(row.pricing) })),
    },
  ],
  guess: guessByName,
  database: { id: "nano-gpt" },
  hasText: true,
  pictures: imagesEndpoint,
  decisions: decisionsEndpoint,
  speech: speechEndpoint({ turns: "nanogpt" }),
  dictation: dictationForm({}),
};
