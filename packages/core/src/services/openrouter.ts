import { decisionsEndpoint, readDecisions } from "./decisions.js";
import { openRouterDictation, readDictationModels } from "./dictation.js";
import { isRecord, num, texts } from "./http.js";
import { guessByName, outputsOf, readModelList, rowsOf } from "./models.js";
import { imagesEndpoint } from "./pictures.js";
import { readSpeechPrices, readSpokenModels, speechEndpoint } from "./speech.js";
import type { ListedModel, ServiceAdapter } from "./types.js";

/** Batch models answer hours later. */
const isBatch = (id: unknown) => typeof id === "string" && id.endsWith(":batch");

function readText(body: unknown): ListedModel[] {
  const rows = rowsOf(body).filter((row) => !isBatch(row.id));
  return readModelList({ data: rows.filter((row) => outputsOf(row).includes("text")) }).map(
    ({ id, info }) => ({ id, info: { ...info, can: ["text"] } }),
  );
}

function readPictures(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (typeof row.id !== "string" || isBatch(row.id)) return [];
    const takes = isRecord(row.supported_parameters) ? row.supported_parameters : {};
    const values = (name: string) => {
      const found = takes[name];
      return isRecord(found) ? texts(found.values) : undefined;
    };
    const references = isRecord(takes.input_references) ? takes.input_references : {};
    // Upscalers and the like only change a picture they are given.
    if ((num(references.min) ?? 0) > 0) return [];
    return [
      {
        id: row.id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["pictures" as const],
          paint: {
            references: num(references.max) ?? 0,
            ratios: values("aspect_ratio"),
            sizes: values("resolution"),
          },
        },
      },
    ];
  });
}

export const openrouter: ServiceAdapter = {
  id: "openrouter",
  name: "OpenRouter",
  protocol: "openai-completions",
  baseUrl: "https://openrouter.ai/api/v1",
  usesKey: true,
  keyPage: "https://openrouter.ai/keys",
  keyCheck: "/key",
  lists: [
    { path: "/models", read: readText },
    { path: "/images/models", read: readPictures },
    { path: "/models?output_modalities=decisions", read: readDecisions() },
    { path: "/audio/speech/models", read: readSpokenModels },
    { path: "/models?output_modalities=speech", read: readSpeechPrices },
    { path: "/audio/transcriptions/models", read: readDictationModels },
  ],
  guess: guessByName,
  database: { id: "openrouter" },
  hasText: true,
  pictures: imagesEndpoint,
  decisions: decisionsEndpoint,
  speech: speechEndpoint({ turns: "openrouter" }),
  dictation: openRouterDictation,
};
