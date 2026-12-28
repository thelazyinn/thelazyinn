import type { PlatformBridge } from "@thelazyinn/platform";
import type { PaintOptions, PictureRequest, PictureSize, PictureUsage } from "../pictures/types.js";

/** How a service takes chat requests. Older versions of the app know a connection only by this. */
export const PROTOCOLS = [
  "openai-completions",
  "anthropic-messages",
  "google-generative-ai",
] as const;
export type Protocol = (typeof PROTOCOLS)[number];

/** What a model can be used for. */
export const ABILITIES = ["text", "pictures", "speech", "dictation", "decisions"] as const;
export type Ability = (typeof ABILITIES)[number];

export type Connection = {
  id: string;
  name: string;
  /** The adapter's id. */
  service: string;
  protocol: Protocol;
  baseUrl: string;
  usesKey: boolean;
};

export type PaintInfo = {
  /** How many reference pictures it takes. */
  references: number;
  /** The model to ask instead when pictures are sent along. */
  editModel?: string;
  /** The shapes it accepts, such as `2:3`. */
  ratios?: string[];
  /** The sizes it accepts, in the service's own spelling. */
  sizes?: string[];
  /** US dollars, for the cheapest size. */
  perPicture?: number;
};

export type Voice = {
  id: string;
  name: string;
  about?: string;
  gender?: "female" | "male" | "neutral";
  /** A tag such as `en-GB`. Left out for voices that speak every language of their model. */
  language?: string;
};

export type SpeechInfo = {
  voices?: string[];
  formats?: string[];
  speed?: { min: number; max: number };
  /** The longest text for one request. */
  maxCharacters?: number;
  /** Takes a direction such as "tired, almost whispering" beside the text. */
  takesDirection?: boolean;
  /** Says it can hand sound over while it is still being made. */
  streams?: boolean;
  /** Sends the time of each word together with the sound. */
  wordTimes?: boolean;
  /** US dollars. */
  perCharacter?: number;
  perSecond?: number;
};

export type ModelInfo = {
  name?: string;
  /** Left out when the service doesn't say. The adapter then goes by the model's name. */
  can?: Ability[];
  contextWindow?: number;
  maxTokens?: number;
  /** Whether it can look at pictures. */
  pictures?: boolean;
  thinking?: boolean;
  /** US dollars for a million tokens. */
  price?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  paint?: PaintInfo;
  speech?: SpeechInfo;
  dictation?: {
    /** How many words it can be told to listen for. */
    words?: number;
    /** US dollars. */
    perSecond?: number;
    /** Shorter recordings are billed as this many seconds. */
    leastSeconds?: number;
  };
  known?: KnownModel;
};

/** What the shared model database says about a model, as it was read last. */
export type KnownModel = {
  readAt: number;
  /** The name it has everywhere, so the same model is known at another service. */
  shared?: string;
  family?: string;
  /** The database's own word, such as `chat` or `transcription`. */
  kind?: string;
  /** Works only over a connection that stays open. */
  isLiveOnly?: boolean;
  /** The service will take it away. */
  isRetiring?: boolean;
  /** A lower price until a moment in time. `info` holds the full price. */
  offer?: { before: number; share: number };
  info: ModelInfo;
};

export type ListedModel = { id: string; info: ModelInfo };

/** What an adapter gets to do one job. */
export type JobContext = {
  platform: Pick<PlatformBridge, "streamFetch">;
  connection: Connection;
  modelId: string;
  info: ModelInfo;
  signal: AbortSignal;
};

export type PaintContext = JobContext & {
  options: PaintOptions;
  /** A reference picture, already redrawn to at most 1024 px. */
  reference(hash: string): Promise<Blob>;
};

export type Painted = {
  bytes: Blob;
  width?: number;
  height?: number;
  usage?: PictureUsage;
};

export type PictureJob = {
  /** How many reference pictures this model takes. */
  references(modelId: string, info: ModelInfo, options: PaintOptions): number;
  /** The service can't say what kind of model it runs, so the person does. */
  asksKind?: boolean;
  /** `request.references` never holds more than `references` allows. */
  paint(ctx: PaintContext, request: PictureRequest): Promise<Painted>;
};

/** One stretch of text in one voice. */
export type SpeechTurn = { voice: string; text: string; direction?: string };
export type SpeechRequest = {
  turns: readonly SpeechTurn[];
  speed?: number;
  /** The language to read in, such as `en`, for services that take one. */
  language?: string;
  /** Ask for the time of each word, where the service has them. */
  wantsWordTimes?: boolean;
};

/** When a word is heard, in seconds from the start of the sound. */
export type WordTime = { text: string; start: number; end: number };

/** Sound as it arrives, or a whole file when it can't be played before its end. */
export type Sound = (
  | { kind: "pcm"; rate: number; channels: number; bytes: ReadableStream<Uint8Array> }
  | { kind: "file"; bytes: ReadableStream<Uint8Array> }
) & {
  /** The times that have arrived so far, from services that send them. */
  words?: () => readonly WordTime[];
};

export type SpeechUsage = { inputTokens?: number; outputTokens?: number };
export type Spoken = {
  sound: Sound;
  /** What the service counted. Ask once the sound has ended. */
  usage?: () => SpeechUsage | undefined;
};

/** What a model can do with a voice, so only that is offered. */
export type SpeechTraits = {
  /** How many voices fit in one request. */
  cast: number;
  /** The service refuses fewer voices than this when it gets several turns. */
  castAtLeast?: number;
  /**
   * How it takes a feeling: beside each turn, once for the whole request, as a word in brackets
   * inside the text, or not at all.
   */
  direction: "turn" | "request" | "brackets" | "none";
  /** Sounds it can make, written as they go into the text. */
  noises: readonly string[];
  maxCharacters: number;
  speed?: { min: number; max: number };
};

export type SpeechJob = {
  traits(modelId: string, info: ModelInfo): SpeechTraits;
  /** Voices are chosen per model unless models share them, as on ElevenLabs. */
  sharesVoices?: boolean;
  voices(ctx: JobContext): Promise<Voice[]>;
  speak(ctx: JobContext, request: SpeechRequest): Promise<Spoken>;
};

export type DictationTraits = {
  /** How many words it can be told to listen for. */
  words: number;
  wordsCostExtra: boolean;
};

export type Dictated = {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  isEstimate?: boolean;
};

export type DictationJob = {
  traits(modelId: string, info: ModelInfo): DictationTraits;
  /** `sound` is a WAV file, and `words` never holds more than the traits allow. */
  write(
    ctx: JobContext,
    request: {
      sound: Uint8Array;
      words: readonly string[];
      seconds: number;
      /** The language that is spoken, such as `en`. Left out, the service finds out. */
      language?: string;
    },
  ): Promise<Dictated>;
};

/** `options` holds what each answer means, by the answer itself. */
export type DecisionQuestion = {
  readonly question: string;
  readonly options: Readonly<Record<string, string>>;
  /** The option that means none of the others. A long list is asked in parts, each with this one. */
  readonly none?: string;
};
export type DecisionAnswer = {
  choice: string;
  /** From 0 to 1, from models that say how sure they are. */
  confidence?: number;
};

export type DecisionJob = {
  decide(
    ctx: JobContext,
    request: { state: string; questions: Readonly<Record<string, DecisionQuestion>> },
  ): Promise<{
    answers: Record<string, DecisionAnswer>;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  }>;
};

/**
 * Everything the app knows about one service. What it can do follows from the jobs it has, so
 * the app never offers something that doesn't work.
 */
export type ServiceAdapter = {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  usesKey: boolean;
  /** Runs on the user's own computer or network, at an address they choose. */
  isLocal?: boolean;
  /** Where to get a key. */
  keyPage?: string;
  /** The header its key goes in, when it isn't the usual one for the protocol. */
  keyHeader?: string;
  /** Built from the service's documentation and never tried with a real account. */
  isUntried?: boolean;
  /** Hosts that belong to this service. The one in `baseUrl` is always included. */
  hosts?: readonly string[];
  /** Read before the models, for services that list those to anyone. */
  keyCheck?: string | { path: string; body: unknown };
  /**
   * For services that don't list their models: these, and those of the shared model database that
   * `takes` accepts.
   */
  unlisted?: { models: readonly string[]; takes: RegExp };
  /** Lists to read, as paths, and how. Models named in several lists are joined. */
  lists: readonly { path: string; read(body: unknown): ListedModel[] }[];
  /** Goes by the name of a model when the service doesn't say what it can do. */
  guess(modelId: string): Ability[];
  /** Its name in the shared model database, and how it counts what isn't text. */
  database?: {
    id: string;
    /** Tokens for a second of sound. */
    soundTokens?: number;
    /** Tokens for a picture of the usual size. */
    pictureTokens?: number;
  };
  /** Whether it writes stories. */
  hasText: boolean;
  pictures?: PictureJob;
  decisions?: DecisionJob;
  speech?: SpeechJob;
  dictation?: DictationJob;
};

export type { PictureRequest, PictureSize };
