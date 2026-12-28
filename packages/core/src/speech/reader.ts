import type { PlatformBridge } from "@thelazyinn/platform";
import { type MessagePart, proseOf, type Store } from "../db/store.js";
import type { Ai } from "../engine/ai.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import { hiddenPrompt } from "../engine/hidden-prompts.js";
import {
  jobModel,
  readSettings,
  type Settings,
  settingsIn,
  talkSettings,
} from "../engine/settings.js";
import type { Turns } from "../engine/turns.js";
import { isRefusal } from "../services/http.js";
import { charactersIn, estimateCost } from "../services/speech.js";
import type {
  JobContext,
  Sound,
  SpeechJob,
  SpeechRequest,
  SpeechTraits,
  Voice,
} from "../services/types.js";
import { withoutCues } from "../sounds/cues.js";
import {
  anyVoice,
  canPerform,
  castVoices,
  NARRATOR,
  onlySpeech,
  readScript,
  type Script,
  scriptFormat,
  scriptRequests,
} from "./script.js";
import { voicesFor } from "./voices.js";
import { FIRST, LATER, nextCut, placeAfterChange, speakable } from "./words.js";

/** Whether it is about voice mode, which can have a model of its own. */
type ForTalk = { isTalk?: boolean };
export type VoiceOwner = { kind: "story" | "character" | "persona"; id: string };

const CHOOSE_READER = "Choose who reads aloud in Settings \u2192 Models";
/** Until the service begins to answer. */
const ANSWER_WITHIN = 90_000;
const SCRIPT_WITHIN = 120_000;
const SCRIPT_ROOM = 8_192;
const VOICES_TOLD = 60;
const SCRIPTS_KEPT = 12;
const SAMPLE = "The fire is lit and the kettle is on. Come in, sit down, and tell me everything.";

export type Chosen = {
  ctx: Omit<JobContext, "signal">;
  job: SpeechJob;
  traits: SpeechTraits;
  /** What the voices are kept under. */
  voiceSet: string;
};

type Told = {
  chatId: string;
  role: string;
  characterId: string | null;
  personaId: string | null;
};

export type CastPerson = {
  participantId: string;
  name: string;
  nickname: string | null;
  kind: "ai" | "human";
  characterId: string | null;
  personaId: string | null;
  owner: VoiceOwner | null;
  about: string | null;
  voice: string | null;
  isChosen: boolean;
};

/** Who reads a story, and in which voice. */
export type StoryCast = {
  narrator: { voice: string | null; isChosen: boolean };
  people: {
    participantId: string;
    name: string;
    kind: "ai" | "human";
    owner: VoiceOwner;
    /** Null until the app picks one, the first time they speak in a performance. */
    voice: string | null;
    isChosen: boolean;
  }[];
  /** Whether the narrator and the characters read together. Otherwise one voice reads it all. */
  isPerformed: boolean;
  /** How many voices the model has room for at a time. */
  most: number;
  /** The message whose reading made the app pick voices, until the person has seen them. */
  pickedFor: string | null;
};

/** Turns messages into sound. The app plays it. */
export class Reader {
  private readonly lists = new Map<string, Promise<Voice[]>>();
  /** Scripts written before, so hearing a message again costs only the voice. */
  private readonly scripts = new Map<string, Script>();
  /** Messages whose reading made the app pick voices, by story. */
  private readonly picked = new Map<string, string>();

  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly events: Events,
    private readonly ai: Ai,
    private readonly turns: Turns,
  ) {}

  async chosen(settings: Settings): Promise<Chosen> {
    const choice = settings.speechModel;
    if (!choice) throw new EngineError("NO_MODEL", CHOOSE_READER);
    const { connection, adapter, info } = await this.ai.listed(choice);
    const job = adapter.speech;
    if (!job) throw new EngineError("NOT_SUPPORTED", "This service can't read aloud");
    const { modelId } = choice;
    return {
      ctx: { platform: this.platform, connection, modelId, info },
      job,
      traits: job.traits(modelId, info),
      voiceSet: job.sharesVoices ? adapter.id : `${adapter.id}/${modelId}`,
    };
  }

  /** What the chosen model can do, so the screens offer only that. */
  async about({
    isTalk,
  }: ForTalk = {}): Promise<(SpeechTraits & { voiceSet: string; canPerform: boolean }) | null> {
    const settings = await this.settings(isTalk);
    if (!settings.speechModel) return null;
    const { traits, voiceSet } = await this.chosen(settings);
    return { ...traits, voiceSet, canPerform: canPerform(traits) };
  }

  /** The voices of the chosen model. Empty when the service has no list, so ids are typed. */
  async voices({ isTalk }: ForTalk = {}): Promise<Voice[]> {
    return this.voicesOf(await this.chosen(await this.settings(isTalk)));
  }

  private async settings(isTalk = false): Promise<Settings> {
    const settings = await readSettings(this.store);
    return isTalk ? talkSettings(settings) : settings;
  }

  voicesOf({ ctx, job, voiceSet }: Chosen): Promise<Voice[]> {
    const key = `${ctx.connection.id}/${voiceSet}`;
    const known = this.lists.get(key);
    if (known) return known;
    const list = job.voices({ ...ctx, signal: AbortSignal.timeout(30_000) });
    this.lists.set(key, list);
    list.catch(() => this.lists.delete(key));
    return list;
  }

  /** Lists are read again after a connection or its models change. */
  forget(): void {
    this.lists.clear();
  }

  async voiceOf({ isTalk, ...owner }: VoiceOwner & ForTalk): Promise<string | null> {
    const settings = await this.settings(isTalk);
    if (!settings.speechModel) return null;
    const { voiceSet } = await this.chosen(settings);
    return this.saved(owner, voiceSet);
  }

  private async saved(owner: VoiceOwner, voiceSet: string): Promise<string | null> {
    const row = await this.store.one<{ voice: string }>(
      "SELECT voice FROM voices WHERE ownerKind = ? AND ownerId = ? AND voiceSet = ? AND isGuess = 0",
      [owner.kind, owner.id, voiceSet],
    );
    return row?.voice ?? null;
  }

  async setVoice({
    owner,
    voice,
    isTalk,
  }: { owner: VoiceOwner; voice: string | null } & ForTalk): Promise<void> {
    const { voiceSet } = await this.chosen(await this.settings(isTalk));
    const key = [owner.kind, owner.id, voiceSet];
    const table = { story: "chats", character: "characters", persona: "personas" }[owner.kind];
    if (!(await this.store.one(`SELECT 1 AS x FROM ${table} WHERE id = ?`, [owner.id]))) {
      throw new EngineError("NOT_FOUND", "That isn't here any more");
    }
    await this.store.batch([
      voice === null
        ? {
            sql: "DELETE FROM voices WHERE ownerKind = ? AND ownerId = ? AND voiceSet = ?",
            params: key,
          }
        : {
            sql: `INSERT INTO voices (ownerKind, ownerId, voiceSet, voice, updatedAt) VALUES (?, ?, ?, ?, ?)
                  ON CONFLICT (ownerKind, ownerId, voiceSet) DO UPDATE SET voice = excluded.voice, isGuess = 0, updatedAt = excluded.updatedAt`,
            params: [...key, voice, this.store.now()],
          },
    ]);
    this.events.changed("voices", owner.id);
  }

  async cast({ chatId, isTalk }: { chatId: string } & ForTalk): Promise<StoryCast | null> {
    const saved = await settingsIn(this.store, chatId);
    const settings = isTalk ? talkSettings(saved) : saved;
    if (!settings.speechModel) return null;
    const chosen = await this.chosen(settings);
    const { traits, voiceSet } = chosen;
    const own = await this.saved({ kind: "story", id: chatId }, voiceSet);
    const narrator = await this.narratorOf(chosen, chatId, settings);
    const people = await this.people(chatId, chosen, narrator, settings);
    return {
      narrator: { voice: narrator || null, isChosen: own !== null },
      people: people.flatMap(({ participantId, name, kind, owner, voice, isChosen }) =>
        owner ? [{ participantId, name, kind, owner, voice, isChosen }] : [],
      ),
      isPerformed: this.isPerformed(chosen, settings) && traits.cast > 1,
      most: traits.cast,
      pickedFor: this.picked.get(chatId) ?? null,
    };
  }

  keepCast(chatId: string): void {
    this.picked.delete(chatId);
    this.events.changed("voices", chatId);
  }

  private isPerformed({ traits }: Chosen, { readingStyle }: Settings): boolean {
    return readingStyle === "performed" && canPerform(traits);
  }

  async narratorOf(chosen: Chosen, chatId: string, settings: Settings): Promise<string> {
    const own = await this.saved({ kind: "story", id: chatId }, chosen.voiceSet);
    return own ?? (await this.usualVoice(chosen, settings));
  }

  /** The voice that reads a whole message: that of who wrote it, or the narrator's. */
  private async voiceFor(chosen: Chosen, told: Told, settings: Settings): Promise<string> {
    const narrator = await this.narratorOf(chosen, told.chatId, settings);
    if (settings.oneVoice === "narrator") return narrator;
    const people = await this.people(told.chatId, chosen, narrator, settings);
    return this.writerOf(people, told)?.voice ?? narrator;
  }

  private writerOf(people: readonly CastPerson[], told: Told): CastPerson | undefined {
    return people.find(
      (one) =>
        (told.characterId && one.characterId === told.characterId) ||
        (told.personaId && one.personaId === told.personaId),
    );
  }

  private async usualVoice(chosen: Chosen, settings: Settings): Promise<string> {
    const usual = settings.speechVoices[chosen.voiceSet];
    if (usual) return usual;
    // Without a list the service may have a voice of its own, or says which it wants.
    return voicesFor(await this.voicesOf(chosen), settings.voiceLanguage)[0]?.id ?? "";
  }

  /** Sends one request and counts it once its sound has ended or was left. */
  async speak(
    chosen: Chosen,
    request: SpeechRequest,
    signal: AbortSignal,
    about: { chatId?: string; messageId?: string },
  ): Promise<Sound> {
    const { ctx, job } = chosen;
    const characters = charactersIn(request);
    const log = (
      outcome: "complete" | "stopped" | "failed",
      seconds = 0,
      tokens?: { inputTokens?: number; outputTokens?: number },
    ) =>
      this.turns.logUsage({
        purpose: "speech",
        connectionName: ctx.connection.name,
        modelId: ctx.modelId,
        outcome,
        ...about,
        ...tokens,
        amount: characters,
        unit: "characters",
        costUsd: estimateCost(ctx.info.speech, { characters, seconds }),
        isEstimate: true,
      });
    const late = new AbortController();
    /** Waits for the service, which may also fall silent in the middle of an answer. */
    const inTime = async <T>(work: () => Promise<T>): Promise<T> => {
      const timer = setTimeout(() => late.abort(), ANSWER_WITHIN);
      const isLate = new Promise<never>((_, reject) => {
        late.signal.addEventListener("abort", () => reject(new Error("late")), { once: true });
      });
      try {
        return await Promise.race([work(), isLate]);
      } finally {
        clearTimeout(timer);
      }
    };
    const problem = (error: unknown) =>
      late.signal.aborted
        ? new EngineError("PROVIDER_ERROR", "The voice took too long to answer")
        : toEngineError(error);
    try {
      const { sound, usage } = await inTime(() =>
        job.speak({ ...ctx, signal: AbortSignal.any([signal, late.signal]) }, request),
      );
      let size = 0;
      const seconds = () => (sound.kind === "pcm" ? size / (sound.rate * sound.channels * 2) : 0);
      let isCounted = false;
      const count = async (outcome: "complete" | "stopped" | "failed") => {
        if (isCounted) return;
        isCounted = true;
        await log(outcome, seconds(), usage?.());
      };
      const reader = sound.bytes.getReader();
      const bytes = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            try {
              const { done, value } = await inTime(() => reader.read());
              if (isCounted) return;
              if (!done) {
                size += value.length;
                controller.enqueue(value);
                return;
              }
              await count("complete");
              controller.close();
            } catch (error) {
              if (isCounted) return;
              await count(signal.aborted ? "stopped" : "failed");
              controller.error(problem(error));
            }
          },
          async cancel() {
            // Counted first, because the read that is waiting ends as if all had arrived.
            const counted = count("stopped");
            await reader.cancel().catch(() => undefined);
            await counted;
          },
        },
        { highWaterMark: 0 },
      );
      return { ...sound, bytes };
    } catch (error) {
      // Once the service took the text it may be paid for, unless it refused.
      if (!isRefusal(error)) await log(signal.aborted ? "stopped" : "failed");
      throw problem(error);
    }
  }

  private async told(messageId: string): Promise<Told> {
    const row = await this.store.one<Told>(
      `SELECT m.chatId, m.role, p.characterId, p.personaId FROM messages m
         LEFT JOIN chat_participants p ON p.id = m.participantId
       WHERE m.id = ? AND m.isDeleted = 0`,
      [messageId],
    );
    if (!row) throw new EngineError("NOT_FOUND", "The message doesn't exist");
    return row;
  }

  /** The text as it is now, also while it is being written. Null once the message is gone. */
  private async textNow(messageId: string): Promise<{ text: string; isDone: boolean } | null> {
    const live = this.turns.live.get(messageId);
    if (live !== undefined) return { text: withoutCues(live, true), isDone: false };
    const row = await this.store.one<{ partsJson: string; status: string }>(
      "SELECT partsJson, status FROM messages WHERE id = ? AND isDeleted = 0",
      [messageId],
    );
    if (!row) return null;
    const text = withoutCues(proseOf(JSON.parse(row.partsJson) as MessagePart[]));
    return { text, isDone: row.status !== "streaming" };
  }

  /** Resolves each time the message may have new text. */
  private follow(messageId: string, signal: AbortSignal) {
    let changes = 0;
    let wake = () => {};
    const note = () => {
      changes += 1;
      wake();
    };
    const offs = [
      this.events.on("reply", (reply) => {
        if (reply.messageId === messageId) note();
      }),
      this.events.on("changed", ({ what }) => {
        if (what === "messages") note();
      }),
      this.events.on("turn", ({ stage }) => {
        if (stage === "ended") note();
      }),
    ];
    signal.addEventListener("abort", () => wake());
    return {
      seen: () => changes,
      since: (seen: number) =>
        new Promise<void>((resolve) => {
          if (changes !== seen || signal.aborted) resolve();
          else wake = resolve;
        }),
      stop: () => {
        for (const off of offs) off();
      },
    };
  }

  /** The words of a message in stretches, following a reply that is still being written. */
  private async *stretches(
    messageId: string,
    most: number,
    signal: AbortSignal,
  ): AsyncGenerator<string> {
    const follow = this.follow(messageId, signal);
    let at = 0;
    let old = "";
    let isFirst = true;
    try {
      while (!signal.aborted) {
        const seen = follow.seen();
        const now = await this.textNow(messageId);
        if (!now) return;
        const { text, isDone } = now;
        if (at > 0 && text !== old) at = placeAfterChange(old, at, text);
        old = text;
        const size = isFirst ? FIRST : { ...LATER, most: Math.min(LATER.most, most) };
        const end = nextCut(text, at, size, isDone);
        if (end !== null) {
          const piece = text.slice(at, end);
          at = end;
          yield piece;
          isFirst = false;
        } else if (isDone) return;
        else await follow.since(seen);
      }
    } finally {
      follow.stop();
    }
  }

  /** The message as requests in one voice, following it while it is written. */
  private async *simple(
    chosen: Chosen,
    messageId: string,
    told: Told,
    settings: Settings,
    signal: AbortSignal,
  ): AsyncGenerator<SpeechRequest> {
    const voice = await this.voiceFor(chosen, told, settings);
    const cast = await this.store.all<{ name: string }>(
      "SELECT name FROM chat_participants WHERE chatId = ?",
      [told.chatId],
    );
    const names = cast.map(({ name }) => name);
    for await (const piece of this.stretches(messageId, chosen.traits.maxCharacters, signal)) {
      const text = speakable(piece, { onlyDialogue: settings.readOnlyDialogue, names });
      if (text) yield { turns: [{ voice, text }] };
    }
  }

  /** The message as a script with a cast. Waits for a reply to be finished first. */
  private async *performed(
    chosen: Chosen,
    messageId: string,
    told: Told,
    settings: Settings,
    signal: AbortSignal,
  ): AsyncGenerator<SpeechRequest> {
    const text = await this.finished(messageId, signal);
    if (!text || !speakable(text)) return;
    const narrator =
      chosen.traits.cast > 1
        ? await this.narratorOf(chosen, told.chatId, settings)
        : await this.voiceFor(chosen, told, settings);
    const people = await this.people(told.chatId, chosen, narrator, settings);
    const script = await this.script(chosen, text, people, narrator, told, settings, signal);
    const about = { chatId: told.chatId, messageId };
    const voices = await this.castOf(chosen, script, people, narrator, settings, about);
    const paragraphs = settings.readOnlyDialogue
      ? onlySpeech(script.paragraphs, text)
      : script.paragraphs;
    yield* scriptRequests(paragraphs, voices, chosen.traits);
  }

  private async finished(messageId: string, signal: AbortSignal): Promise<string | null> {
    const follow = this.follow(messageId, signal);
    try {
      while (!signal.aborted) {
        const seen = follow.seen();
        const now = await this.textNow(messageId);
        if (!now || now.isDone) return now?.text ?? null;
        await follow.since(seen);
      }
      return null;
    } finally {
      follow.stop();
    }
  }

  async people(
    chatId: string,
    chosen: Chosen,
    narrator: string,
    { voiceLanguage }: Settings,
  ): Promise<CastPerson[]> {
    const rows = await this.store.all<{
      participantId: string;
      name: string;
      nickname: string | null;
      kind: "ai" | "human";
      characterId: string | null;
      personaId: string | null;
      about: string | null;
      voice: string | null;
      isGuess: number | null;
    }>(
      `SELECT p.id AS participantId, p.name, coalesce(c.nickname, u.nickname) AS nickname, p.kind, p.characterId, p.personaId,
              coalesce(json_extract(c.cardJson, '$.data.description'), u.description) AS about,
              v.voice, v.isGuess
         FROM chat_participants p
         LEFT JOIN characters c ON c.id = p.characterId
         LEFT JOIN personas u ON u.id = p.personaId
         LEFT JOIN voices v ON v.voiceSet = ?
           AND v.ownerKind = CASE WHEN p.characterId IS NULL THEN 'persona' ELSE 'character' END
           AND v.ownerId = coalesce(p.characterId, p.personaId)
        WHERE p.chatId = ? ORDER BY p.rowid`,
      [chosen.voiceSet, chatId],
    );
    const people = rows.map(
      ({ isGuess, ...row }): CastPerson => ({
        ...row,
        owner: row.characterId
          ? { kind: "character", id: row.characterId }
          : row.personaId
            ? { kind: "persona", id: row.personaId }
            : null,
        isChosen: isGuess === 0,
      }),
    );
    if (people.every(({ voice, isChosen }) => !voice || isChosen)) return people;
    // A voice the app picked is given up once the narrator or someone else was given it, or when
    // it belongs to another language.
    const offered = voicesFor(await this.voicesOf(chosen), voiceLanguage);
    const inUse = new Set([narrator]);
    for (const { voice, isChosen } of people) if (voice && isChosen) inUse.add(voice);
    for (const person of people) {
      if (!person.voice || person.isChosen) continue;
      const isFine = !inUse.has(person.voice) && offered.some(({ id }) => id === person.voice);
      if (isFine) inUse.add(person.voice);
      else person.voice = null;
    }
    return people;
  }

  private async script(
    chosen: Chosen,
    text: string,
    people: CastPerson[],
    narrator: string,
    told: Told,
    settings: Settings,
    signal: AbortSignal,
  ): Promise<Script> {
    const { traits, voiceSet } = chosen;
    const key = JSON.stringify([voiceSet, narrator, people.map(({ name }) => name), text]);
    const known = this.scripts.get(key);
    if (known) return known;
    const ref = jobModel(settings, "scriptModel");
    if (!ref) throw new EngineError("NO_MODEL", "No model is chosen yet");
    const needVoice = traits.cast > 1 ? people.filter(({ voice }) => !voice) : [];
    const passage = {
      people: people.map(({ name, about }) => ({ name, about: about?.slice(0, 240) ?? "" })),
      writtenFor: this.writerOf(people, told)?.name,
      needVoice: needVoice.map(({ name }) => name),
      ...(needVoice.length > 0 && {
        voices: voicesFor(await this.voicesOf(chosen), settings.voiceLanguage).slice(
          0,
          VOICES_TOLD,
        ),
        taken: [narrator, ...people.flatMap(({ voice }) => (voice ? [voice] : []))],
      }),
      passage: text,
    };
    const late = AbortSignal.timeout(SCRIPT_WITHIN);
    let said: string;
    try {
      said = await this.turns.ask({
        purpose: "script",
        ref,
        system: `${await hiddenPrompt(this.store, "performScript")}\n\n${scriptFormat(traits)}`,
        text: JSON.stringify(passage, null, 1),
        chatId: told.chatId,
        signal: AbortSignal.any([signal, late]),
        maxTokens: SCRIPT_ROOM,
      });
    } catch (error) {
      if (!late.aborted) throw error;
      throw new EngineError("SCRIPT_FAILED", "The script writer took too long");
    }
    const names = people.map(({ name }) => name);
    const script = readScript(said, text, names, traits.noises);
    if (!script) {
      throw new EngineError("SCRIPT_FAILED", "The script writer's answer can't be performed", {
        providerMessage: said.slice(0, 400),
      });
    }
    this.scripts.set(key, script);
    const [oldest] = this.scripts.keys();
    if (this.scripts.size > SCRIPTS_KEPT && oldest) this.scripts.delete(oldest);
    return script;
  }

  /** Each device may guess for itself, so a guess never counts as a change to the character. */
  async keepGuess(owner: VoiceOwner, { voiceSet }: Chosen, voice: string): Promise<void> {
    await this.store.batch(
      this.store.unrecorded([
        {
          sql: `INSERT INTO voices (ownerKind, ownerId, voiceSet, voice, isGuess, updatedAt)
                VALUES (?, ?, ?, ?, 1, ?)
                ON CONFLICT (ownerKind, ownerId, voiceSet) DO UPDATE
                SET voice = excluded.voice, updatedAt = excluded.updatedAt WHERE isGuess = 1`,
          params: [owner.kind, owner.id, voiceSet, voice, this.store.now()],
        },
      ]),
    );
  }

  /** Gives everyone who speaks a voice, and keeps the ones the app picked. */
  private async castOf(
    chosen: Chosen,
    script: Script,
    people: CastPerson[],
    narrator: string,
    { voiceLanguage }: Settings,
    { chatId, messageId }: { chatId: string; messageId: string },
  ): Promise<Map<string, string>> {
    if (chosen.traits.cast === 1)
      return new Map(people.map(({ name }) => [name, narrator])).set(NARRATOR, narrator);
    const speaking = new Set(script.paragraphs.flat().map(({ who }) => who));
    const offered = voicesFor(await this.voicesOf(chosen), voiceLanguage);
    let hasPicked = false;
    const taken = new Set([narrator, ...people.flatMap(({ voice }) => (voice ? [voice] : []))]);
    for (const person of people) {
      const { owner } = person;
      if (person.voice || !speaking.has(person.name) || !owner) continue;
      const picked = script.voices[person.name];
      const isFree = offered.some(({ id }) => id === picked) && !taken.has(picked ?? "");
      const voice = isFree ? (picked ?? null) : anyVoice(owner.id, offered, taken);
      if (!voice) continue;
      person.voice = voice;
      taken.add(voice);
      hasPicked = true;
      await this.keepGuess(owner, chosen, voice);
    }
    if (hasPicked) {
      this.picked.set(chatId, messageId);
      this.events.changed("voices", chatId);
    }
    return castVoices(script, people, narrator, chosen.traits.cast);
  }

  /**
   * Reads a message. Each request goes out only when the player asks for more, so stopping early
   * doesn't pay for the rest. `isSimple` reads in one voice whatever the settings say.
   */
  async read(input: { messageId: string; isSimple?: boolean }): Promise<ReadableStream<Sound>> {
    const { messageId, isSimple } = input;
    const told = await this.told(messageId);
    const settings = await settingsIn(this.store, told.chatId);
    const chosen = await this.chosen(settings);
    const stop = new AbortController();
    const isPerformed = !isSimple && this.isPerformed(chosen, settings);
    const requests = (isPerformed ? this.performed : this.simple).call(
      this,
      chosen,
      messageId,
      told,
      settings,
      stop.signal,
    );
    let hasSpoken = false;
    return new ReadableStream<Sound>(
      {
        pull: async (controller) => {
          try {
            const { done, value } = await requests.next();
            if (stop.signal.aborted) return;
            if (done && hasSpoken) controller.close();
            else if (done) throw new EngineError("NOTHING_TO_READ", NOTHING(settings));
            else {
              hasSpoken = true;
              const request = { ...value, ...this.manner(chosen, settings) };
              const about = { chatId: told.chatId, messageId };
              controller.enqueue(await this.speak(chosen, request, stop.signal, about));
            }
          } catch (error) {
            if (!stop.signal.aborted) controller.error(toEngineError(error));
          }
        },
        cancel: () => {
          stop.abort();
          void requests.return(undefined);
        },
      },
      { highWaterMark: 0 },
    );
  }

  manner(
    { traits: { speed } }: Chosen,
    { speechSpeed, voiceLanguage }: Settings,
  ): Pick<SpeechRequest, "speed" | "language"> {
    return {
      speed: speed && Math.min(speed.max, Math.max(speed.min, speechSpeed)),
      ...(voiceLanguage && { language: voiceLanguage }),
    };
  }

  /** Reads a line of its own, to hear a voice before choosing it. */
  async try({ voice, isTalk }: { voice?: string } & ForTalk): Promise<ReadableStream<Sound>> {
    const settings = await this.settings(isTalk);
    const chosen = await this.chosen(settings);
    const request = {
      turns: [{ voice: voice ?? (await this.usualVoice(chosen, settings)), text: SAMPLE }],
      ...this.manner(chosen, settings),
    };
    const stop = new AbortController();
    let isSent = false;
    return new ReadableStream<Sound>(
      {
        pull: async (controller) => {
          if (isSent) {
            controller.close();
            return;
          }
          isSent = true;
          controller.enqueue(await this.speak(chosen, request, stop.signal, {}));
        },
        cancel: () => stop.abort(),
      },
      { highWaterMark: 0 },
    );
  }
}

const NOTHING = ({ readOnlyDialogue }: Settings) =>
  readOnlyDialogue
    ? "Nobody says anything in this message, and only dialogue is read"
    : "There is nothing to read aloud in this message";
