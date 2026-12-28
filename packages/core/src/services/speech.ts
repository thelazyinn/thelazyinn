import { fromBase64 } from "@thelazyinn/platform";
import { EngineError } from "../engine/errors.js";
import { asGender, GEMINI_VOICES, voiceFromId } from "../speech/voices.js";
import { answerIn, baseOf, cleanProviderText, isRecord, num, send, texts } from "./http.js";
import { priceOf, readModelList, rowsOf } from "./models.js";
import type {
  JobContext,
  ListedModel,
  ModelInfo,
  Sound,
  SpeechInfo,
  SpeechJob,
  SpeechRequest,
  SpeechTraits,
  SpeechUsage,
  Voice,
  WordTime,
} from "./types.js";

/** What services send for raw sound when they don't say. HeyGen is the one known exception. */
const USUAL_RATE = 24_000;
const rateOf = (modelId: string) => (/heygen/i.test(modelId) ? 44_100 : USUAL_RATE);

const ELEVEN_NOISES = ["[laughs]", "[sighs]", "[gasps]", "[clears throat]"];
const GEMINI_NOISES = ["<laugh>", "<sigh>", "<breath>", "<cough>", "<short pause>"];
const isGemini38 = (modelId: string) => /gemini-3\.[89].*tts/i.test(modelId);
const isActingEleven = (modelId: string) =>
  /eleven(labs)?[-_/a-z]*[-_]v[34](?![\d.])/i.test(modelId);

/** How a model takes feelings goes by its family, since no list says it. */
function acting(modelId: string, info: ModelInfo): Pick<SpeechTraits, "direction" | "noises"> {
  if (isGemini38(modelId)) return { direction: "turn", noises: GEMINI_NOISES };
  if (isActingEleven(modelId)) return { direction: "brackets", noises: ELEVEN_NOISES };
  if (/heygen|fish-audio|drama-3/i.test(modelId)) return { direction: "brackets", noises: [] };
  if (info.speech?.takesDirection) return { direction: "request", noises: [] };
  return { direction: "none", noises: [] };
}

const DEFAULT_LIMIT = 3_000;

// Reading sound

/** Bytes read so far, put back in front of the rest. */
function rejoin(
  first: Uint8Array,
  reader: ReadableStreamDefaultReader<Uint8Array>,
): ReadableStream<Uint8Array> {
  let held: Uint8Array | undefined = first;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (held) {
          const bytes = held;
          held = undefined;
          if (bytes.length > 0) {
            controller.enqueue(bytes);
            return;
          }
        }
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
}

const ascii = (bytes: Uint8Array, at: number, length = 4) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

type WavStart = { rate: number; channels: number; from: number };

/** Where the sound begins in a WAV file, "more" when its start hasn't all arrived. */
export function readWavStart(bytes: Uint8Array): WavStart | "more" | "other" {
  if (bytes.length < 12) return "more";
  if (ascii(bytes, 0) !== "RIFF" || ascii(bytes, 8) !== "WAVE") return "other";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format: { rate: number; channels: number } | undefined;
  for (let at = 12; ; ) {
    if (at + 8 > bytes.length) return "more";
    const name = ascii(bytes, at);
    const size = view.getUint32(at + 4, true);
    if (name === "data") return format ? { ...format, from: at + 8 } : "other";
    if (at + 8 + size > bytes.length) return "more";
    if (name === "fmt ") {
      const isPlain = [1, 0xfffe].includes(view.getUint16(at + 8, true));
      if (!isPlain || view.getUint16(at + 22, true) !== 16) return "other";
      format = { channels: view.getUint16(at + 10, true), rate: view.getUint32(at + 12, true) };
    }
    at += 8 + size + (size % 2);
  }
}

const noSound = (said?: string) =>
  new EngineError("PROVIDER_ERROR", "The service didn't send back any sound", {
    providerMessage: said ? cleanProviderText(said) : undefined,
  });

/** What a service sent, going by its own word and then by the first bytes. */
export async function soundOf(response: Response, usualRate: number): Promise<Sound> {
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("json")) throw noSound(await response.text());
  const reader = response.body?.getReader();
  if (!reader) throw noSound();
  let first = new Uint8Array(0);
  const readMore = async () => {
    const { done, value } = await reader.read();
    if (done) return false;
    const joined = new Uint8Array(first.length + value.length);
    joined.set(first);
    joined.set(value, first.length);
    first = joined;
    return true;
  };
  while (first.length < 12 && (await readMore()));
  if (first.length === 0) throw noSound();
  const isRaw = /pcm|l16/.test(type);
  const isFile = /mpeg|mp3|ogg|opus|flac|aac|mp4|webm/.test(type);
  if (ascii(first, 0) === "RIFF") {
    let start = readWavStart(first);
    while (start === "more" && (await readMore())) start = readWavStart(first);
    if (typeof start === "string") return { kind: "file", bytes: rejoin(first, reader) };
    const { rate, channels, from } = start;
    return { kind: "pcm", rate, channels, bytes: rejoin(first.slice(from), reader) };
  }
  const looksPacked =
    ["OggS", "fLaC"].includes(ascii(first, 0)) ||
    ascii(first, 0, 3) === "ID3" ||
    (!isRaw && first[0] === 0xff && ((first[1] ?? 0) & 0xe0) === 0xe0);
  if (looksPacked || (isFile && !isRaw)) return { kind: "file", bytes: rejoin(first, reader) };
  return {
    kind: "pcm",
    rate: Number(/rate=(\d+)/.exec(type)?.[1]) || usualRate,
    channels: Number(/channels=(\d+)/.exec(type)?.[1]) || 1,
    bytes: rejoin(first, reader),
  };
}

// OpenAI's way, which OpenRouter, NanoGPT and servers at home copy

const valuesOf = (field: unknown): string[] | undefined =>
  isRecord(field) && Array.isArray(field.values) ? texts(field.values) : undefined;

/** OpenRouter's list of voices, formats and limits. */
export function readSpokenModels(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (typeof row.id !== "string") return [];
    const parts = (list: unknown) => (Array.isArray(list) ? list.filter(isRecord) : []);
    const out = parts(row.output_modalities).find((one) => one.type === "speech");
    const takes = isRecord(out?.supported_parameters) ? out.supported_parameters : {};
    const text = parts(row.input_modalities).find((one) => one.type === "text");
    const speed = isRecord(takes.speed) ? takes.speed : {};
    const [min, max] = [num(speed.min), num(speed.max)];
    return [
      {
        id: row.id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["speech" as const],
          speech: {
            voices: valuesOf(takes.voice),
            formats: valuesOf(takes.response_format),
            speed: min !== undefined && max !== undefined ? { min, max } : undefined,
            maxCharacters: num(text?.max_characters),
            takesDirection: "instructions" in takes,
            // Without events the times come only after all of the sound.
            wordTimes:
              (valuesOf(takes.timestamp_granularities)?.includes("word") &&
                valuesOf(takes.stream_format)?.includes("sse")) ||
              undefined,
            streams: true,
          },
        },
      },
    ];
  });
}

/** Gemini counts 25 tokens for a second of sound. */
const TOKENS_PER_SECOND = 25;

/** OpenRouter prices most voices by the character, and others by the second or by the token. */
export function readSpeechPrices(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    const price = priceOf(row.pricing, false);
    if (typeof row.id !== "string" || !price) return [];
    const { input, output } = price;
    const speech: SpeechInfo =
      output === 0
        ? { perCharacter: input }
        : output >= 0.0001
          ? { perCharacter: input, perSecond: output }
          : { perCharacter: input / 4, perSecond: output * TOKENS_PER_SECOND };
    return [{ id: row.id, info: { can: ["speech" as const], speech } }];
  });
}

/** `en_paul_neutral` becomes "En paul neutral"; long ids stay as they are. */
export function voiceName(id: string): string {
  if (/^[0-9a-f-]{16,}$/i.test(id)) return id;
  const words = id.replace(/[_:]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function speechEndpoint({
  turns: way,
}: {
  /** How the service takes several voices, when it does. */
  turns?: "openrouter" | "nanogpt";
}): SpeechJob {
  const castOf = (modelId: string): Pick<SpeechTraits, "cast" | "castAtLeast"> => {
    if (way === "openrouter") {
      if (/gemini.*tts/i.test(modelId)) return { cast: 2 };
      if (/fish-audio/i.test(modelId) && !/\/s1$/i.test(modelId)) return { cast: 4 };
    }
    if (way === "nanogpt" && /gemini-3\.8-flash-tts/i.test(modelId)) {
      return { cast: 2, castAtLeast: 2 };
    }
    return { cast: 1 };
  };
  return {
    traits: (modelId, info) => ({
      ...castOf(modelId),
      ...acting(modelId, info),
      maxCharacters: Math.min(info.speech?.maxCharacters ?? DEFAULT_LIMIT, 5_000),
      speed: info.speech?.speed,
    }),
    voices: async ({ info }) =>
      (info.speech?.voices ?? []).map((id) => voiceFromId(id, voiceName(id))),
    async speak(ctx, { turns, speed, wantsWordTimes }) {
      const { modelId, info } = ctx;
      const formats = info.speech?.formats;
      const isTimed =
        way === "openrouter" &&
        wantsWordTimes &&
        info.speech?.wordTimes &&
        formats?.includes("pcm") === true;
      const format = !formats
        ? "wav"
        : (["pcm", "wav"].find((one) => formats.includes(one)) ?? formats[0] ?? "mp3");
      const isCast = new Set(turns.map(({ voice }) => voice)).size > 1;
      const [first] = turns;
      const text = turns.map((turn) => turn.text).join("\n\n");
      const direction = [
        ...new Set(turns.flatMap((turn) => (turn.direction ? [turn.direction] : []))),
      ].join(", then ");
      const body = {
        model: modelId,
        input: isCast
          ? turns.map(({ text, voice, direction }) => ({
              text,
              ...(voice && { voice }),
              ...(direction && { instructions: direction }),
            }))
          : text,
        ...(!isCast && first?.voice && { voice: first.voice }),
        ...(!isCast && direction && { instructions: direction }),
        response_format: format,
        ...(speed !== undefined && speed !== 1 && { speed }),
        ...(way === "nanogpt" && info.speech?.streams && { stream: true }),
        ...(isTimed && { stream_format: "sse", timestamp_granularities: ["word"] }),
      };
      const response = await send(
        ctx,
        `${baseOf(ctx)}/audio/speech`,
        { "content-type": "application/json" },
        JSON.stringify(body),
      );
      if (isTimed && /event-stream/.test(response.headers.get("content-type") ?? "")) {
        return { sound: timedSound(response, rateOf(modelId)) };
      }
      return { sound: await soundOf(response, rateOf(modelId)) };
    },
  };
}

/** Sound that comes as events, with the times of the words between them. */
function timedSound(response: Response, rate: number): Sound {
  if (!response.body) throw noSound();
  const events = eventsOf(response.body);
  const words: WordTime[] = [];
  let hasSound = false;
  const bytes = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        for (;;) {
          const { done, value: event } = await events.next();
          if (done) {
            if (hasSound) controller.close();
            else controller.error(noSound());
            return;
          }
          if (!isRecord(event)) continue;
          if (isRecord(event.error)) {
            await events.return(undefined);
            controller.error(noSound(String(event.error.message ?? "")));
            return;
          }
          if (Array.isArray(event.words)) {
            for (const word of event.words.filter(isRecord)) {
              const [start, end] = [num(word.start), num(word.end)];
              const text = word.text ?? word.word;
              if (typeof text === "string" && start !== undefined && end !== undefined) {
                words.push({ text, start, end });
              }
            }
          }
          const data = event.audio ?? event.delta ?? event.data;
          if (event.type === "speech.audio.delta" && typeof data === "string") {
            hasSound = true;
            controller.enqueue(fromBase64(data));
            return;
          }
        }
      },
      async cancel() {
        await events.return(undefined);
      },
    },
    { highWaterMark: 0 },
  );
  return { kind: "pcm", rate, channels: 1, bytes, words: () => words };
}

// Google

/** Speech models may not say that they answer the usual way, so they are read by name. */
export function readGoogleModels(body: unknown): ListedModel[] {
  const spoken = rowsOf(body).filter((row) => /-tts(-|$)/.test(String(row.name)));
  const bare = spoken.map(({ supportedGenerationMethods: _, ...row }) => row);
  const ids = new Set(bare.map((row) => String(row.name).replace(/^models\//, "")));
  return [
    ...readModelList(body).filter(({ id }) => !ids.has(id)),
    ...readModelList(bare).map(({ id, info }) => ({
      id,
      info: { ...info, can: ["speech" as const] },
    })),
  ];
}

/** The events of a streamed answer, each as the JSON it carries. */
export async function* eventsOf(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += decoder.decode(value, { stream: !done });
      const lines = rest.split(/\r?\n/);
      rest = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        const data = /^data:\s*(.*)$/.exec(line)?.[1];
        if (!data || data === "[DONE]") continue;
        yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export const geminiSpeech: SpeechJob = {
  traits: (modelId, info) => ({
    cast: isGemini38(modelId) ? 2 : 1,
    ...acting(modelId, info),
    maxCharacters: 4_000,
  }),
  async voices(ctx) {
    if (!isGemini38(ctx.modelId)) return [...GEMINI_VOICES];
    const body = await sendRead(ctx, `${baseOf(ctx)}/voices?page_size=1000`);
    const known = new Set(GEMINI_VOICES.map(({ id }) => id.toLowerCase()));
    const more = (Array.isArray(body.voices) ? body.voices : []).filter(isRecord);
    return [
      ...GEMINI_VOICES,
      ...more.flatMap((row): Voice[] => {
        const { id, display_name: name } = row;
        if (typeof id !== "string") return [];
        if ([id, name].some((one) => known.has(String(one).toLowerCase()))) return [];
        const about = [row.accent, row.description].filter((one) => typeof one === "string" && one);
        const [language] = [row.language_code].flat();
        return [
          {
            id,
            name: typeof name === "string" ? name : id,
            about: about.join(", ").slice(0, 160) || undefined,
            gender: asGender(row.gender),
            language: typeof language === "string" ? language : undefined,
          },
        ];
      }),
    ];
  },
  async speak(ctx, { turns }) {
    const model = ctx.modelId.replace(/^models\//, "");
    const voices = [...new Set(turns.map(({ voice }) => voice))];
    const isCast = voices.length > 1;
    const takesNotes = isGemini38(model);
    const response = await send(
      ctx,
      `${baseOf(ctx)}/interactions`,
      { "content-type": "application/json" },
      JSON.stringify({
        model,
        input: [
          {
            type: "user_input",
            content: turns.map(({ text, voice, direction }) => ({
              type: "text",
              text,
              ...(takesNotes &&
                (isCast || direction) && {
                  annotations: [
                    {
                      type: "speech_metadata",
                      ...(isCast && { speaker: voice }),
                      ...(direction && { style: direction }),
                    },
                  ],
                }),
            })),
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: isCast
            ? { speakers: voices.map((voice) => ({ speaker: voice, voice })) }
            : [{ voice: voices[0] }],
        },
        // Google keeps requests unless it is told not to.
        store: false,
        stream: true,
      }),
    );
    if (!response.body) throw noSound();
    let usage: SpeechUsage | undefined;
    const events = eventsOf(response.body);
    let hasSound = false;
    const bytes = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          for (;;) {
            const { done, value: event } = await events.next();
            if (done) {
              if (hasSound) controller.close();
              else controller.error(noSound());
              return;
            }
            if (!isRecord(event)) continue;
            if (isRecord(event.error)) {
              await events.return(undefined);
              controller.error(noSound(String(event.error.message ?? "")));
              return;
            }
            const interaction = isRecord(event.interaction) ? event.interaction : {};
            if (isRecord(interaction.usage)) {
              usage = {
                inputTokens: num(interaction.usage.total_input_tokens),
                outputTokens: num(interaction.usage.total_output_tokens),
              };
            }
            const { delta } = event;
            if (isRecord(delta) && delta.type === "audio" && typeof delta.data === "string") {
              hasSound = true;
              controller.enqueue(fromBase64(delta.data));
              return;
            }
          }
        },
        async cancel() {
          await events.return(undefined);
        },
      },
      { highWaterMark: 0 },
    );
    return {
      sound: { kind: "pcm", rate: USUAL_RATE, channels: 1, bytes },
      usage: () => usage,
    };
  },
};

// Vertex AI has the same voices behind another kind of request.

export const vertexSpeech: SpeechJob = {
  traits: geminiSpeech.traits,
  voices: async () => [...GEMINI_VOICES],
  async speak(ctx, { turns }) {
    const voices = [...new Set(turns.map(({ voice }) => voice))];
    const isCast = voices.length > 1;
    const isNew = isGemini38(ctx.modelId);
    const voiceConfig = (voice: string | undefined) =>
      isNew ? { voice } : { prebuiltVoiceConfig: { voiceName: voice } };
    const response = await send(
      ctx,
      `${baseOf(ctx)}/models/${ctx.modelId}:streamGenerateContent?alt=sse`,
      { "content-type": "application/json" },
      JSON.stringify({
        contents: [
          {
            role: "user",
            parts: turns.map(({ text, voice, direction }) => ({
              text,
              ...(isNew &&
                (isCast || direction) && {
                  speechMetadata: {
                    ...(isCast && { speaker: voice }),
                    ...(direction && { style: direction }),
                  },
                }),
            })),
          },
        ],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: isCast
            ? {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: voices.map((voice) => ({
                    speaker: voice,
                    voiceConfig: voiceConfig(voice),
                  })),
                },
              }
            : { voiceConfig: voiceConfig(voices[0]) },
        },
      }),
    );
    if (!response.body) throw noSound();
    const events = eventsOf(response.body);
    let usage: SpeechUsage | undefined;
    let hasSound = false;
    let reason: unknown;
    const bytes = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          for (;;) {
            const { done, value: event } = await events.next();
            if (done) {
              if (hasSound) controller.close();
              else controller.error(noSound(typeof reason === "string" ? reason : undefined));
              return;
            }
            if (!isRecord(event)) continue;
            if (isRecord(event.error)) {
              await events.return(undefined);
              controller.error(noSound(String(event.error.message ?? "")));
              return;
            }
            if (isRecord(event.usageMetadata)) {
              usage = {
                inputTokens: num(event.usageMetadata.promptTokenCount),
                outputTokens: num(event.usageMetadata.candidatesTokenCount),
              };
            }
            const said = answerIn(event);
            reason = said.reason ?? reason;
            const sound = said.parts.flatMap(({ inlineData }) =>
              isRecord(inlineData) && typeof inlineData.data === "string"
                ? [fromBase64(inlineData.data)]
                : [],
            );
            if (sound.length === 0) continue;
            hasSound = true;
            for (const piece of sound) controller.enqueue(piece);
            return;
          }
        },
        async cancel() {
          await events.return(undefined);
        },
      },
      { highWaterMark: 0 },
    );
    return {
      sound: { kind: "pcm", rate: USUAL_RATE, channels: 1, bytes },
      usage: () => usage,
    };
  },
};

// ElevenLabs

export function readElevenModels(body: unknown): ListedModel[] {
  return rowsOf(body).flatMap((row) => {
    if (typeof row.model_id !== "string" || row.can_do_text_to_speech !== true) return [];
    return [
      {
        id: row.model_id,
        info: {
          name: typeof row.name === "string" ? row.name : undefined,
          can: ["speech" as const],
          speech: { maxCharacters: num(row.maximum_text_length_per_request), streams: true },
        },
      },
    ];
  });
}

const sendRead = async (ctx: JobContext, url: string): Promise<Record<string, unknown>> => {
  const response = await send(ctx, url, { accept: "application/json" });
  try {
    const body: unknown = JSON.parse(await response.text());
    if (isRecord(body)) return body;
  } catch {
    // reported below
  }
  throw new EngineError("PROVIDER_ERROR", "The service gave an answer the app can't read");
};

/** Longer dialogues can end early, its documentation says. */
const DIALOGUE_LIMIT = 2_000;
const VOICE_PAGES = 5;

export const elevenSpeech: SpeechJob = {
  sharesVoices: true,
  traits: (modelId, info) => {
    const canAct = isActingEleven(modelId);
    return {
      cast: canAct ? 10 : 1,
      ...acting(modelId, info),
      maxCharacters: canAct ? DIALOGUE_LIMIT : Math.min(info.speech?.maxCharacters ?? 5_000, 5_000),
      speed: { min: 0.7, max: 1.2 },
    };
  },
  async voices(ctx) {
    const base = baseOf(ctx).replace(/\/v1$/, "/v2");
    const found: Voice[] = [];
    let next = "";
    for (let page = 0; page < VOICE_PAGES; page += 1) {
      const token = next ? `&next_page_token=${encodeURIComponent(next)}` : "";
      const body = await sendRead(ctx, `${base}/voices?page_size=100${token}`);
      for (const row of Array.isArray(body.voices) ? body.voices.filter(isRecord) : []) {
        if (typeof row.voice_id !== "string") continue;
        const { language, gender, ...labels } = isRecord(row.labels) ? row.labels : {};
        found.push({
          id: row.voice_id,
          name: typeof row.name === "string" ? row.name : row.voice_id,
          about: texts(Object.values(labels)).join(", ") || undefined,
          gender: asGender(gender),
          // Its voices speak every language, but keep the accent of the one they were made in.
          language: typeof language === "string" ? language : undefined,
        });
      }
      if (body.has_more !== true || typeof body.next_page_token !== "string") break;
      next = body.next_page_token;
    }
    return found;
  },
  async speak(ctx, { turns, speed, language }) {
    const isCast = new Set(turns.map(({ voice }) => voice)).size > 1;
    const text = turns.map((turn) => turn.text).join("\n\n");
    const spoken = language && !/multilingual_v2/.test(ctx.modelId) && { language_code: language };
    const path = isCast
      ? "text-to-dialogue/stream"
      : `text-to-speech/${encodeURIComponent(turns[0]?.voice ?? "")}/stream`;
    const body = isCast
      ? {
          model_id: ctx.modelId,
          inputs: turns.map(({ text, voice }) => ({ text, voice_id: voice })),
          ...spoken,
        }
      : {
          model_id: ctx.modelId,
          text,
          ...spoken,
          ...(speed !== undefined && speed !== 1 && { voice_settings: { speed } }),
        };
    const response = await send(
      ctx,
      `${baseOf(ctx)}/${path}?output_format=pcm_24000`,
      { "content-type": "application/json" },
      JSON.stringify(body),
    );
    return { sound: await soundOf(response, USUAL_RATE) };
  },
};

/** What a request will have cost, for services that don't say afterwards. */
export function estimateCost(
  info: SpeechInfo | undefined,
  used: { characters: number; seconds: number },
): number | undefined {
  if (!info || (info.perCharacter === undefined && info.perSecond === undefined)) return undefined;
  return (info.perCharacter ?? 0) * used.characters + (info.perSecond ?? 0) * used.seconds;
}

export const charactersIn = (request: SpeechRequest): number =>
  request.turns.reduce((sum, { text }) => sum + text.length, 0);
