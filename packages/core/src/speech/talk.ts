import { type MessagePart, type Store, searchTextOf } from "../db/store.js";
import type { Chats } from "../engine/chats.js";
import { decide } from "../engine/decide.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import { type Settings, settingsIn, talkSettings } from "../engine/settings.js";
import { MOST_IN_A_ROW, type TalkPlan, type Turns } from "../engine/turns.js";
import type { Backdrops } from "../pictures/backdrop.js";
import type { PictureSize } from "../pictures/types.js";
import type { Sound } from "../services/types.js";
import type { Cue } from "../sounds/cues.js";
import type { HeardSound, Soundscape } from "../sounds/soundscape.js";
import type { Listener } from "./listener.js";
import type { CastPerson, Chosen, Reader } from "./reader.js";
import { anyVoice, NARRATOR, scriptRequests } from "./script.js";
import { cutLines, limitCues, readLines, type SpokenLine, storyText } from "./talk-lines.js";
import { voicesFor } from "./voices.js";

const CAST_WITHIN = 12_000;
const VOICES_TOLD = 40;
const WAITS = [1_500, 4_000];
const MOST_EFFECTS = 2;

const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
const namesOf = ({ name, nickname }: CastPerson) => [name, nickname?.trim() ?? ""].filter(Boolean);

/** One line, with its sound. */
export type TalkLine = {
  id: string;
  /** Null for the narrator. */
  participantId: string | null;
  text: string;
  sound: Sound;
  cues: readonly TalkCue[];
  /** Effects that stood alone after the last words, known once the reply is over. */
  lateCues: Promise<readonly TalkCue[]>;
  /** The reply it belongs to, known once all of it is written. One promise for all its lines. */
  messageId: Promise<string>;
};
/** A sound effect in a line, `at` characters into its text. It may still be on its way. */
export type TalkCue = Pick<Cue, "place" | "loudness"> & {
  at: number;
  effect: Promise<HeardSound | null>;
};

type Reply = TalkPlan & {
  participantId: string;
  messageId?: string;
  lines: SpokenLine[];
  /** Its message, once the whole reply is there. */
  isWritten: Promise<string>;
};
type Waiting = { id: string; reply: Reply; index: number };
type Session = {
  stop: AbortController;
  replies: Reply[];
  lines: Map<string, { reply: Reply; index: number }>;
  queue: Waiting[];
  isOver: boolean;
  error?: EngineError;
  wake: () => void;
  running: Promise<void>;
};

/** A spoken conversation in a story: the person talks, and whoever is there answers out loud. */
export class Talk {
  private readonly sessions = new Map<string, Session>();
  private readonly casting = new Map<string, Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly events: Events,
    private readonly turns: Turns,
    private readonly chats: Chats,
    private readonly reader: Reader,
    private readonly listener: Listener,
    private readonly backdrops: Backdrops,
    private readonly sounds: Soundscape,
  ) {}

  /** Gets ready: everyone who can speak has a voice before the first word. */
  async open({ chatId, size }: { chatId: string; size?: PictureSize }): Promise<void> {
    this.turns.letGo(chatId);
    void this.backdrops.look(chatId, size);
    const settings = talkSettings(await settingsIn(this.store, chatId));
    const chosen = await this.reader.chosen(settings);
    await this.cast(chatId, chosen, settings);
  }

  /** Writes down what the person said, with the model chosen for voice mode. */
  write(input: { chatId: string; sound: Uint8Array; seconds: number }): Promise<string> {
    return this.listener.write({ ...input, isTalk: true });
  }

  private cast(chatId: string, chosen: Chosen, settings: Settings): Promise<void> {
    const running = this.casting.get(chatId);
    if (running) return running;
    const work = this.pickVoices(chatId, chosen, settings).finally(() =>
      this.casting.delete(chatId),
    );
    this.casting.set(chatId, work);
    return work;
  }

  /** Finds a fitting voice for everyone who has none. */
  private async pickVoices(chatId: string, chosen: Chosen, settings: Settings): Promise<void> {
    const narrator = await this.reader.narratorOf(chosen, chatId, settings);
    const people = await this.reader.people(chatId, chosen, narrator, settings);
    const open = people.filter(({ kind, voice, owner }) => kind === "ai" && !voice && owner);
    if (open.length === 0) return;
    const offered = voicesFor(await this.reader.voicesOf(chosen), settings.voiceLanguage);
    const taken = new Set([narrator, ...people.flatMap(({ voice }) => (voice ? [voice] : []))]);
    const free = offered.filter(({ id }) => !taken.has(id)).slice(0, VOICES_TOLD);
    if (free.length === 0) return;
    const options = Object.fromEntries(
      free.map(({ id, name, gender, about }) => [
        id,
        [name, gender, about].filter(Boolean).join(", "),
      ]),
    );
    const signal = AbortSignal.timeout(CAST_WITHIN);
    const picked =
      free.length < 2
        ? undefined
        : await decide(
            { store: this.store, ai: this.turns.ai, turns: this.turns },
            {
              purpose: "script",
              chatId,
              settings,
              fallback: settings.talkModel ?? settings.mainModel,
              state: open.map(({ name, about }) => `${name}: ${about?.slice(0, 600)}`).join("\n\n"),
              keep: "start",
              questions: Object.fromEntries(
                open.map(({ name }, index) => [
                  `voice${index + 1}`,
                  { question: `Which voice suits ${name} best?`, options },
                ]),
              ),
              signal,
            },
          ).catch(() => undefined);
    for (const [index, person] of open.entries()) {
      const choice = picked?.answers[`voice${index + 1}`]?.choice;
      const voice =
        choice && !taken.has(choice) ? choice : anyVoice(person.participantId, free, taken);
      if (!voice || !person.owner) continue;
      taken.add(voice);
      await this.reader.keepGuess(person.owner, chosen, voice);
    }
    this.events.changed("voices", chatId);
  }

  /** Sends what the person said and hands over the answer line by line, as it is asked for. */
  async say(input: {
    chatId: string;
    text?: string;
    speakerId?: string;
  }): Promise<ReadableStream<TalkLine>> {
    const { chatId } = input;
    const before = this.end(chatId);
    const session: Session = {
      stop: new AbortController(),
      replies: [],
      lines: new Map(),
      queue: [],
      isOver: false,
      wake: () => {},
      running: Promise.resolve(),
    };
    // From here on, cutting in is about this answer and not the one before.
    this.sessions.set(chatId, session);
    const prepare = async () => {
      await before;
      await this.turns.giveWay(chatId);
      const settings = talkSettings(await settingsIn(this.store, chatId));
      const chosen = await this.reader.chosen(settings);
      // Whoever stops waiting shouldn't have to wait for voices to be found.
      await Promise.race([this.cast(chatId, chosen, settings), aborted(session.stop.signal)]);
      const narrator = await this.reader.narratorOf(chosen, chatId, settings);
      const people = await this.reader.people(chatId, chosen, narrator, settings);
      return { settings, chosen, narrator, people };
    };
    const prepared = prepare();
    let isSent = () => {};
    let isRefused = (_: unknown) => {};
    const sent = new Promise<void>((resolve, reject) => {
      isSent = resolve;
      isRefused = reject;
    });
    session.running = prepared
      .then(({ settings, chosen, people }) =>
        this.converse(session, input, settings, chosen, people, isSent),
      )
      .catch((error) => {
        isRefused(error);
        if (!session.stop.signal.aborted) session.error = toEngineError(error);
      })
      .finally(() => {
        session.isOver = true;
        session.wake();
      });
    await sent;
    const { settings, chosen, narrator } = await prepared;
    return new ReadableStream<TalkLine>(
      {
        pull: async (controller) => {
          try {
            const next = await this.next(session);
            if (session.stop.signal.aborted) return;
            if (!next) {
              if (session.error) controller.error(session.error);
              else controller.close();
              return;
            }
            controller.enqueue(
              await this.voiced(next, session, chatId, settings, chosen, narrator),
            );
          } catch (error) {
            if (session.stop.signal.aborted) return;
            controller.error(toEngineError(error));
            // Nobody would hear what the others say after this.
            session.stop.abort();
          }
        },
        cancel: () => session.stop.abort(),
      },
      { highWaterMark: 0 },
    );
  }

  private async next(session: Session): Promise<Waiting | undefined> {
    for (;;) {
      const waiting = session.queue.shift();
      if (waiting || session.isOver || session.stop.signal.aborted) return waiting;
      await new Promise<void>((resolve) => {
        session.wake = resolve;
        session.stop.signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
  }

  /** Writes the answers. The next one starts while the last is still being heard, so nobody waits. */
  private async converse(
    session: Session,
    { chatId, text, speakerId }: { chatId: string; text?: string; speakerId?: string },
    settings: Settings,
    chosen: Chosen,
    people: readonly CastPerson[],
    isSent: () => void,
  ): Promise<void> {
    const { signal } = session.stop;
    if (signal.aborted) {
      // They spoke on before the answer began, so only their words are kept.
      if (text) await this.turns.send({ chatId, text, noReply: true, keepsDraft: true });
      return isSent();
    }
    let next = speakerId;
    for (let round = 0; round < MOST_IN_A_ROW && !signal.aborted; round += 1) {
      const reply = this.newReply(session, settings, chosen, people);
      const { status, error } = await this.turns.untilEnded(
        chatId,
        () =>
          round === 0 && text
            ? this.turns.send({ chatId, text, speakerId: next, talk: reply, keepsDraft: true })
            : this.turns.reply({ chatId, speakerId: next, talk: reply }),
        isSent,
      );
      if (status === "complete") {
        void this.backdrops.look(chatId);
        void this.sounds.look(chatId);
      }
      if (status === "failed") throw error ?? new EngineError("PROVIDER_ERROR", "The reply failed");
      if (status === "stopped" || signal.aborted) return;
      if (settings.groupReplies === "one" || round + 1 === MOST_IN_A_ROW) return;
      next = await this.turns.whoReacts(chatId, reply.participantId, settings, signal, true);
      if (!next) return;
    }
  }

  private newReply(
    session: Session,
    settings: Settings,
    chosen: Chosen,
    people: readonly CastPerson[],
  ): Reply {
    const { noises } = chosen.traits;
    const withEffects = this.sounds.isOn(settings) && settings.effectLevel !== "off";
    const read = (raw: string, isDone: boolean) => {
      const own = people.find(({ participantId }) => participantId === reply.participantId);
      const names = {
        own: own ? [...namesOf(own), own.name.split(" ")[0] ?? ""] : [],
        others: people.filter((one) => one !== own).flatMap(namesOf),
        noises,
      };
      const lines = readLines(raw, isDone, names);
      const kept = lines.filter(({ isNarrator }) => settings.talkNarrator || !isNarrator);
      return limitCues(isDone && kept.length === 0 ? lines : kept, withEffects ? MOST_EFFECTS : 0);
    };
    const queueNew = (lines: SpokenLine[]) => {
      for (let index = reply.lines.length; index < lines.length; index += 1) {
        const id = this.store.id();
        session.lines.set(id, { reply, index });
        session.queue.push({ id, reply, index });
      }
      reply.lines = lines;
      session.wake();
    };
    let written = (_: string) => {};
    const reply: Reply = {
      isWritten: new Promise((resolve) => {
        written = resolve;
      }),
      participantId: "",
      lines: [],
      withNarrator: settings.talkNarrator,
      noises,
      withEffects,
      model: settings.talkModel,
      speaker: (id) => {
        reply.participantId = id;
      },
      hear: (raw) => queueNew(read(raw, false)),
      finish: (raw, messageId) => {
        reply.messageId = messageId;
        const lines = read(raw, true);
        queueNew(lines);
        written(messageId);
        return storyText(lines);
      },
    };
    session.replies.push(reply);
    return reply;
  }

  private async voiced(
    { id, reply, index }: Waiting,
    session: Session,
    chatId: string,
    settings: Settings,
    chosen: Chosen,
    narrator: string,
  ): Promise<TalkLine> {
    const line = reply.lines[index] as SpokenLine;
    const { signal } = session.stop;
    // Looked for while the voice is made, so they are ready when the voice gets there.
    const look = (cue: SpokenLine["cues"][number]): TalkCue => ({
      at: cue.at,
      place: cue.place,
      loudness: cue.loudness,
      effect: this.sounds.effect(chatId, cue, line.shown),
    });
    const cues = line.cues.map(look);
    const lateCues = reply.isWritten.then(() =>
      (reply.lines[index]?.cues.slice(cues.length) ?? []).map(look),
    );
    const people = await this.reader.people(chatId, chosen, narrator, settings);
    const own = people.find(({ participantId }) => participantId === reply.participantId)?.voice;
    const who = line.isNarrator ? NARRATOR : reply.participantId;
    const requests = scriptRequests(
      [[{ who, text: line.spoken, feeling: line.isNarrator ? "" : line.feeling }]],
      new Map([
        [NARRATOR, narrator],
        [reply.participantId, own ?? narrator],
      ]),
      chosen.traits,
    );
    const request = {
      turns: requests.flatMap(({ turns }) => turns),
      ...this.reader.manner(chosen, settings),
      wantsWordTimes: true,
    };
    const speak = () => this.reader.speak(chosen, request, signal, { chatId });
    let sound: Sound | undefined;
    for (const wait of WAITS) {
      try {
        sound = await speak();
        break;
      } catch (error) {
        const { code } = toEngineError(error);
        if (code !== "RATE_LIMITED" && code !== "CREDIT_IN_USE") throw error;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait);
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        signal.throwIfAborted();
      }
    }
    return {
      id,
      participantId: line.isNarrator ? null : reply.participantId,
      text: line.shown,
      sound: sound ?? (await speak()),
      cues,
      lateCues,
      messageId: reply.isWritten,
    };
  }

  /** Stops what is still being written or spoken. Everything written so far stays. */
  private async end(chatId: string): Promise<Session | undefined> {
    const session = this.sessions.get(chatId);
    if (!session) return undefined;
    this.sessions.delete(chatId);
    session.stop.abort();
    if (!session.isOver) await this.turns.stop(chatId);
    await session.running;
    return session;
  }

  /**
   * The person cut in. The story keeps what was heard: `heard` characters of a line, and all lines
   * before it. Without a line, nothing was heard yet.
   */
  async cut({
    chatId,
    line,
    heard = 0,
  }: {
    chatId: string;
    line?: string;
    heard?: number;
  }): Promise<void> {
    const session = await this.end(chatId);
    if (!session) return;
    const last = line ? session.lines.get(line) : undefined;
    const lastAt = last ? session.replies.indexOf(last.reply) : -1;
    // From the end, so each deletion takes away the newest message.
    for (let at = session.replies.length - 1; at >= Math.max(lastAt, 0); at -= 1) {
      const reply = session.replies[at];
      if (!reply?.messageId) continue;
      const { messageId } = reply;
      const kept = at === lastAt && last ? cutLines(reply.lines, last.index, heard) : null;
      if (kept) await this.rewrite(chatId, messageId, storyText(kept));
      else await this.chats.deleteMessage({ chatId, messageId });
    }
  }

  private async rewrite(chatId: string, messageId: string, text: string): Promise<void> {
    const row = await this.store.one<{ partsJson: string }>(
      "SELECT partsJson FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
      [messageId, chatId],
    );
    if (!row) return;
    const old = JSON.parse(row.partsJson) as MessagePart[];
    const at = old.findIndex((part) => part.type === "text");
    const parts = old.flatMap((part, index): MessagePart[] =>
      part.type !== "text" ? [part] : index === at ? [{ type: "text", text }] : [],
    );
    await this.store.batch([
      {
        sql: "UPDATE messages SET partsJson = ?, searchText = ?, status = 'complete', errorJson = NULL, updatedAt = ? WHERE id = ?",
        params: [JSON.stringify(parts), searchTextOf(parts), this.store.now(), messageId],
      },
    ]);
    this.events.changed("messages", chatId);
  }

  /** The app closes. */
  async close(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((chatId) => this.end(chatId)));
  }
}
