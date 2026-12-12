import type { PostTurnContext, PromptInjection, PromptInjectorContext } from "./hooks.js";
import type { ChatParticipant, JsonObject } from "./types.js";

export interface BaseSlotProvider {
  /** Unique within this addon; Core scopes globally as `${addonId}:${id}`. */
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface STTTranscribeOptions {
  readonly mimeType?: string;
  readonly language?: string;
  readonly promptHint?: string;
  readonly providerOptions?: JsonObject;
  readonly signal?: AbortSignal;
}

export interface STTStreamingSession {
  pushAudio(chunk: Uint8Array): void;
  finish(): Promise<{ readonly text: string; readonly language?: string }>;
  abort(): void;
}

export interface STTProvider extends BaseSlotProvider {
  transcribe(
    audio: Uint8Array,
    options?: STTTranscribeOptions,
  ): Promise<{ readonly text: string; readonly language?: string }>;
  startSession?(
    options: STTTranscribeOptions & { readonly onPartial?: (text: string) => void },
  ): Promise<STTStreamingSession>;
}

export interface TTSVoice {
  readonly id: string;
  readonly name: string;
  readonly language?: string;
  readonly previewUrl?: string;
}

export interface TTSRequest {
  readonly text: string;
  readonly chatId?: string;
  readonly messageId?: string;
  readonly speaker?: ChatParticipant;
  readonly participants?: readonly ChatParticipant[];
  readonly voiceId?: string;
  readonly speed?: number;
  readonly providerOptions?: JsonObject;
  /** Optional status callback for multi-step pipelines (e.g. AI-directed multi-voice synthesis). */
  readonly onProgress?: (status: string) => void;
  readonly signal?: AbortSignal;
}

export interface TTSAudioResult {
  readonly audio: Uint8Array;
  readonly mimeType: string;
}

export interface TTSProvider extends BaseSlotProvider {
  listVoices(signal?: AbortSignal): Promise<readonly TTSVoice[]>;
  synthesize(request: TTSRequest): Promise<TTSAudioResult>;
  synthesizeStream?(request: TTSRequest): AsyncIterable<TTSAudioResult>;
}

export interface ImageReference {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly role?: "character" | "style" | "scene";
}

export interface ImageGenerateRequest {
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly chatId?: string;
  readonly characterId?: string;
  readonly aspectRatio?: string;
  readonly size?: string;
  readonly seed?: number;
  readonly referenceImages?: readonly ImageReference[];
  readonly providerOptions?: JsonObject;
  readonly onProgress?: (status: string) => void;
  readonly signal?: AbortSignal;
}

export interface ImageProvider extends BaseSlotProvider {
  generate(request: ImageGenerateRequest): Promise<{
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly revisedPrompt?: string;
    readonly seed?: number;
  }>;
}

export interface MemorySearchItem {
  readonly id?: string;
  readonly text: string;
  readonly score: number;
  readonly createdAt?: number;
}

export interface MemoryEngine extends BaseSlotProvider {
  recall(ctx: PromptInjectorContext): Promise<readonly PromptInjection[]>;
  compact(ctx: PostTurnContext): Promise<void>;
  search?(chatId: string, query: string, limit?: number): Promise<readonly MemorySearchItem[]>;
  clear?(chatId: string): Promise<void>;
}

export interface SyncRecord {
  readonly table: string;
  readonly id: string;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
  readonly payload: JsonObject;
}

export interface SyncPushRejection {
  readonly id: string;
  readonly reason: "conflict" | "invalid" | "error";
  readonly message?: string;
}

export interface SyncAdapter extends BaseSlotProvider {
  getStatus(signal?: AbortSignal): Promise<{
    readonly connected: boolean;
    readonly lastSyncedAt?: number;
    readonly detail?: string;
  }>;
  pull(
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<{
    readonly records: readonly SyncRecord[];
    readonly nextCursor: string;
    readonly hasMore: boolean;
  }>;
  push(
    records: readonly SyncRecord[],
    signal?: AbortSignal,
  ): Promise<{
    readonly acceptedIds: readonly string[];
    readonly rejected?: readonly SyncPushRejection[];
  }>;
  hasBlob?(sha256: string, signal?: AbortSignal): Promise<boolean>;
  uploadBlob(
    sha256: string,
    bytes: Uint8Array,
    mimeType: string,
    signal?: AbortSignal,
  ): Promise<void>;
  downloadBlob(sha256: string, signal?: AbortSignal): Promise<Uint8Array | null>;
}

export interface CatalogItem {
  readonly id: string;
  readonly name: string;
  readonly tagline?: string;
  readonly author?: string;
  readonly tags: readonly string[];
  readonly thumbnailUrl?: string;
  readonly container: "png" | "json" | "charx";
  readonly spec?: "ccv2" | "ccv3";
  readonly updatedAt?: number;
}

export interface CatalogSource extends BaseSlotProvider {
  search(query: {
    readonly text?: string;
    readonly tags?: readonly string[];
    readonly page?: number;
    readonly pageSize?: number;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly items: readonly CatalogItem[]; readonly hasMore: boolean }>;
  fetchCard(
    itemId: string,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string; readonly fileName: string }>;
}

export interface SlotProviderMap {
  stt: STTProvider;
  tts: TTSProvider;
  image: ImageProvider;
  memory: MemoryEngine;
  sync: SyncAdapter;
  catalog: CatalogSource;
}
