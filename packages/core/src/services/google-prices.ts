import { MAX_REFERENCES } from "./pictures.js";
import type { ModelInfo } from "./types.js";

/** US dollars for a million tokens: in, out, and read again from the cache. */
type Price = readonly [input: number, output: number, cached?: number];
/** What costs half as much until the end of 2026. */
const HALF_UNTIL = Date.UTC(2027, 0, 1);

/**
 * Google's list of models has no prices, so these are from its price page, read in December 2026:
 * https://aistudio.google.com/docs/pricing
 */
const TEXT: Record<string, Price> = {
  "gemini-4-carbon": [4, 20, 0.2],
  "gemini-4-neon": [3, 15, 0.15],
  // The price page leaves the 4 out of this name, and the list of models has it.
  "gemini-helium": [1.5, 7.5, 0.075],
  "gemini-4-helium": [1.5, 7.5, 0.075],
  "gemini-4-hydrogen": [1.5, 7.5, 0.075],
  "gemini-3.8-flash": [1.5, 7.5, 0.15],
  "gemini-3.6-flash": [1.5, 7.5, 0.15],
  "gemini-3.5-flash-lite": [0.3, 2.5, 0.03],
  "gemini-3.1-flash-lite": [0.25, 1.5, 0.025],
  "gemini-3.1-pro-preview": [2, 12, 0.2],
  "gemini-3.1-pro-preview-customtools": [2, 12, 0.2],
  "gemini-3-flash-preview": [0.5, 3, 0.05],
  "gemini-2.5-flash-lite": [0.1, 0.4, 0.01],
  "gemini-transcribe-1": [1.25, 7.5],
  "gemini-3.5-transcribe": [2, 12],
};
const SPEECH: Record<string, Price> = {
  "gemini-3.8-flash-tts": [1, 18],
  "gemini-3.8-flash-lite-tts": [1, 12],
  "gemini-3.1-flash-tts-preview": [1, 20],
  "gemini-2.5-flash-preview-tts": [0.5, 10],
  "gemini-2.5-pro-preview-tts": [1, 20],
};
const HALVED = /^gemini-3\.(8-flash|6-flash|8-flash-tts|8-flash-lite-tts)$/;
/** US dollars for a picture of the usual size. */
const PICTURES: Record<string, number> = {
  "gemini-nano-banana-3": 0.0336,
  "gemini-nano-banana-2.1": 0.0336,
  "gemini-3.1-flash-image": 0.067,
  "gemini-3.1-flash-lite-image": 0.0336,
  "gemini-3-pro-image": 0.134,
  "gemini-2.5-flash-image": 0.039,
};

/** Google counts 25 tokens for a second of sound, and about four characters for a token. */
const TOKENS_PER_SECOND = 25;
const CHARACTERS_PER_TOKEN = 4;

export function googlePrices(modelId: string, now: number): ModelInfo {
  const share = HALVED.test(modelId) && now < HALF_UNTIL ? 0.5 : 1;
  const text = TEXT[modelId];
  if (text) {
    const [input, output, cached] = text;
    return {
      price: {
        input: input * share,
        output: output * share,
        ...(cached !== undefined && { cacheRead: cached * share }),
      },
    };
  }
  const speech = SPEECH[modelId];
  if (speech) {
    return {
      speech: {
        perCharacter: (speech[0] * share) / 1e6 / CHARACTERS_PER_TOKEN,
        perSecond: (speech[1] * share * TOKENS_PER_SECOND) / 1e6,
      },
    };
  }
  const perPicture = PICTURES[modelId];
  return perPicture === undefined ? {} : { paint: { references: MAX_REFERENCES, perPicture } };
}
