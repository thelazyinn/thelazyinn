import type { PlatformBridge } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { Ai } from "../engine/ai.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import { readSettings, settingsIn, talkSettings } from "../engine/settings.js";
import type { Turns } from "../engine/turns.js";
import { isRefusal } from "../services/http.js";
import type { Dictated, DictationTraits } from "../services/types.js";
import { expectedWords } from "./expected-words.js";
import type { StoryWords } from "./story-words.js";

const ANSWER_WITHIN = 75_000;
const RECENT_MESSAGES = 20;
/** Services take about a hundred words, so the newest leave room for the lorebooks. */
const LEARNED_FIRST = 50;

/** Turns what the person says into words. The app records it and nothing here is kept. */
export class Listener {
  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly ai: Ai,
    private readonly turns: Turns,
    private readonly learned: StoryWords,
  ) {}

  private async chosen(isTalk = false) {
    const saved = await readSettings(this.store);
    const settings = isTalk ? talkSettings(saved) : saved;
    const ref = settings.dictationModel;
    if (!ref) {
      throw new EngineError(
        "NO_MODEL",
        "Choose who writes down what you say in Settings \u2192 Models",
      );
    }
    const { connection, adapter, info } = await this.ai.listed(ref);
    const job = adapter.dictation;
    if (!job) throw new EngineError("NOT_SUPPORTED", "This service can't take dictation");
    return { ref, settings, job, connection, info, traits: job.traits(ref.modelId, info) };
  }

  /** What the chosen model can do, so the screens offer only that. */
  async about(): Promise<DictationTraits | null> {
    const { dictationModel } = await readSettings(this.store);
    return dictationModel && (await this.chosen()).traits;
  }

  /** Writes down one stretch of speech, a WAV file. */
  async write(input: {
    chatId: string;
    sound: Uint8Array;
    seconds: number;
    isTalk?: boolean;
  }): Promise<string> {
    const { chatId, sound, seconds, isTalk } = input;
    const { ref, settings, job, connection, info, traits } = await this.chosen(isTalk);
    const takesWords = settings.dictationWords && traits.words > 0;
    const words = takesWords ? (await this.words(chatId)).slice(0, traits.words) : [];
    // What it finds helps from the next stretch on, so nothing waits for it.
    if (takesWords) void this.learned.look(chatId).catch(() => undefined);
    const log = (outcome: "complete" | "failed", said?: Dictated) =>
      this.turns.logUsage({
        purpose: "dictation",
        connectionName: connection.name,
        modelId: ref.modelId,
        outcome,
        chatId,
        amount: Math.round(seconds * 10) / 10,
        unit: "seconds",
        ...said,
      });
    const signal = AbortSignal.timeout(ANSWER_WITHIN);
    let said: Dictated;
    try {
      said = await job.write(
        { platform: this.platform, connection, modelId: ref.modelId, info, signal },
        {
          sound,
          words,
          seconds,
          language: (await settingsIn(this.store, chatId)).voiceLanguage ?? undefined,
        },
      );
    } catch (error) {
      if (!isRefusal(error)) await log("failed");
      if (!signal.aborted) throw toEngineError(error);
      throw new EngineError("PROVIDER_ERROR", "The service took too long to write that down");
    }
    await log("complete", { ...said, ...(await this.estimate(ref, said)) });
    return said.text.replace(/\s+/g, " ").trim();
  }

  private async estimate(
    ref: Parameters<Ai["ready"]>[0],
    said: Dictated,
  ): Promise<Pick<Dictated, "costUsd" | "isEstimate">> {
    const { inputTokens, outputTokens, costUsd } = said;
    if (costUsd !== undefined || (inputTokens === undefined && outputTokens === undefined)) {
      return {};
    }
    const price = (await this.ai.ready(ref)).info.price;
    if (!price) return {};
    return {
      costUsd: ((inputTokens ?? 0) * price.input + (outputTokens ?? 0) * price.output) / 1e6,
      isEstimate: true,
    };
  }

  /** After a reply, looks for new words in stories where the person dictates. */
  async replied(chatId: string): Promise<void> {
    if (!(await this.learned.isUsed(chatId))) return;
    const { settings, traits } = await this.chosen();
    if (settings.dictationWords && traits.words > 0) await this.learned.look(chatId);
  }

  /** Names and places that ordinary dictation would spell wrong. */
  private async words(chatId: string): Promise<string[]> {
    const [cast, lore, recent, learned] = await Promise.all([
      this.store.all<{ name: string }>(
        "SELECT name FROM chat_participants WHERE chatId = ? AND coalesce(characterId, personaId) IS NOT NULL ORDER BY rowid",
        [chatId],
      ),
      this.store.all<{ name: string }>(
        `SELECT e.name FROM lorebook_entries e JOIN lorebooks b ON b.id = e.lorebookId
          WHERE e.isEnabled = 1 AND b.isEnabled = 1 AND (b.isGlobal = 1 OR EXISTS (
            SELECT 1 FROM lorebook_links l WHERE l.lorebookId = b.id AND (l.chatId = ?1 OR
              l.characterId IN (SELECT characterId FROM chat_participants WHERE chatId = ?1))))
          ORDER BY e.priority DESC, e.sortOrder LIMIT 200`,
        [chatId],
      ),
      this.store.all<{ searchText: string }>(
        `SELECT searchText FROM messages WHERE chatId = ? AND isDeleted = 0
          ORDER BY createdAt DESC LIMIT ?`,
        [chatId, RECENT_MESSAGES],
      ),
      this.learned.list(chatId),
    ]);
    return expectedWords({
      names: [
        ...cast.map(({ name }) => name),
        ...learned.slice(0, LEARNED_FIRST),
        ...lore.map(({ name }) => name),
        ...learned.slice(LEARNED_FIRST),
      ],
      texts: recent.map(({ searchText }) => searchText),
    });
  }
}
