import type { Sound, TalkCue, TalkLine } from "@thelazyinn/core";
import type { Dictating } from "./dictationStore";
import type { Track } from "./playerStore";
import { paceOf, type SpokenWord, startsOf, USUAL_PACE, wordsOf } from "./wordTimes";

type Line = { id: string; participantId: string | null; words: readonly SpokenWord[] };
export type Talking = {
  phase: "idle" | "opening" | "listening" | "writing" | "thinking" | "speaking" | "failed";
  /** What the person said last. */
  said: string;
  /** What is being spoken. It stays after its end, until something else happens. */
  line: Line | null;
  /** Whose words are on the screen. They stay to be read again until others take their place. */
  shown: Line | null;
  /** Who is about to answer, as soon as that is known, until something is heard. */
  nextId: string | null;
  /** The microphone was on, but nothing was said. */
  isEmpty: boolean;
  problem?: unknown;
};

/** Things that happen, for the small sounds and taps. */
export type Moment =
  | "open"
  | "send"
  | "discard"
  | "speaker"
  | "narrator"
  | "cut"
  | "rest"
  | "problem";

type Dictation = {
  start: (chatId: string, onLost: () => void, onSilence?: () => void) => Promise<void>;
  stop: () => Promise<string | undefined>;
  retry: () => Promise<string | undefined>;
  cancel: () => void;
  state: () => Dictating | null;
  subscribe: (listener: () => void) => () => void;
};
type Player = {
  play: (id: string, read: () => Promise<ReadableStream<Sound>>) => Promise<void>;
  stop: () => void;
  close: () => void;
  unlock: () => unknown;
  track: () => Track | undefined;
};
type Deps = {
  chatId: string;
  dictation: Dictation;
  player: Player;
  say: (text: string | undefined) => Promise<ReadableStream<TalkLine>>;
  cut: (heard: { line?: string; heard?: number }) => Promise<void>;
  /** Whether a pause sends, and the microphone opens again after the answer. */
  isHandsFree: () => boolean;
  /** Whether the narrator's words are for reading too. */
  showsNarrator: () => boolean;
  onMoment: (moment: Moment) => void;
  /** The voice has reached a sound effect. */
  onCue: (cue: TalkCue) => void;
  /** An answer begins, or all of it was heard. It doesn't end when it is cut off. */
  onAnswer: (stage: "begin" | "end") => void;
  /** The voice has said all of a reply. An answer can have several. */
  onReplyHeard: (messageId: string) => void;
  /** Something went wrong with what was said before, while the screen has moved on. */
  onProblem: (problem: unknown) => void;
};

const START: Talking = {
  phase: "idle",
  said: "",
  line: null,
  shown: null,
  nextId: null,
  isEmpty: false,
};

/** Who is out of the row: only whose words can be read. */
export const whoIsOut = ({ shown }: Talking): string | null => shown?.participantId ?? null;

/** A spoken conversation, one turn after another. */
export function createTalk(deps: Deps) {
  const { chatId, dictation, player, onMoment, onCue, onAnswer, onReplyHeard, onProblem } = deps;
  let state = START;
  /** Counts what the person starts and stops. Work that comes back late sees it is no longer wanted. */
  let run = 0;
  let isClosed = false;
  /** What was taken back or shortened has to be saved before the next message. */
  let settling: Promise<void> = Promise.resolve();
  let lines = new Map<Sound, TalkLine>();
  let failedAt: "words" | "answer" = "answer";
  /** What was said and isn't in the story yet. */
  let unsent: string | undefined;
  let isSending = false;
  /** How far the last line was heard. The player forgets it when it stops. */
  let last: { line: string; heard: number } | undefined;
  /** The effects of the line that is heard, which are still to come. */
  let cues: { line: string; left: TalkCue[] } | undefined;
  /** The reply that is heard. */
  let reply: Promise<string> | undefined;
  const paces = new Map<string | null, number>();
  const listeners = new Set<() => void>();

  const set = (changes: Partial<Talking>) => {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  };
  const fail = (problem: unknown, at: typeof failedAt) => {
    failedAt = at;
    onMoment("problem");
    // The problem takes the place of the words.
    set({ phase: "failed", problem, shown: null, nextId: null });
  };

  /** Where the voice is in the line that is heard now. */
  const progress = () => {
    const track = player.track();
    const line = track && lines.get(track.sound);
    if (!track || !line) return undefined;
    const words = state.line?.id === line.id ? state.line.words : wordsOf(line.text);
    const { length, isWhole, pauses, seconds, sound } = track;
    const pace = paces.get(line.participantId) ?? USUAL_PACE;
    const starts = startsOf(words, { length, isWhole, pauses, pace, told: sound.words?.() });
    if (isWhole) paces.set(line.participantId, paceOf(words, length));
    const at = starts.findLastIndex((start) => start <= seconds);
    return { line, words, starts, seconds, at, isOver: isWhole && seconds >= length - 0.1 };
  };

  const playCues = (reached: number) => {
    while (cues?.left[0] && cues.left[0].at <= reached) onCue(cues.left.shift() as TalkCue);
  };

  const replyHeard = () => {
    void reply?.then(onReplyHeard);
    reply = undefined;
  };

  const note = () => {
    const now = progress();
    if (now) last = { line: now.line.id, heard: now.words[now.at]?.end ?? 0 };
    return now;
  };

  const send = async (text: string | undefined) => {
    isSending = true;
    try {
      const answers = await deps.say(text);
      unsent = undefined;
      return answers;
    } catch (problem) {
      if (isClosed) onProblem(problem);
      throw problem;
    } finally {
      isSending = false;
    }
  };

  /** Nobody waits for an answer any more, but what they said belongs in the story. */
  const keepWords = () => {
    if (!unsent || isSending) return;
    const answers = send(unsent);
    void deps.cut({}).catch(onProblem);
    void answers.then((stream) => stream.cancel()).catch(() => undefined);
  };

  const answer = async (text: string | undefined) => {
    unsent = text;
    run += 1;
    const mine = run;
    lines = new Map();
    last = undefined;
    cues = undefined;
    reply = undefined;
    onAnswer("begin");
    set({ phase: "thinking", line: null, nextId: null, isEmpty: false, problem: undefined });
    try {
      await settling;
      if (mine !== run) {
        if (isClosed) keepWords();
        return;
      }
      await player.play(`talk:${mine}`, async () => {
        const reader = (await send(text)).getReader();
        return new ReadableStream<Sound>(
          {
            async pull(controller) {
              const { done, value } = await reader.read();
              if (done) return controller.close();
              lines.set(value.sound, value);
              controller.enqueue(value.sound);
            },
            cancel: (reason) => reader.cancel(reason),
          },
          { highWaterMark: 0 },
        );
      });
    } catch (problem) {
      if (mine === run) fail(problem, "answer");
      return;
    }
    if (mine !== run || state.phase === "failed") return;
    playCues(Number.POSITIVE_INFINITY);
    replyHeard();
    onAnswer("end");
    onMoment("rest");
    set({ phase: "idle", nextId: null });
    if (deps.isHandsFree()) void listen();
  };

  const said = async (words: Promise<string | undefined>) => {
    run += 1;
    const mine = run;
    set({ phase: "writing" });
    const text = (await words)?.trim();
    if (mine !== run) return;
    const problem = dictation.state()?.problem;
    if (problem) return fail(problem, "words");
    if (!text) return set({ phase: "idle", said: "", isEmpty: true });
    set({ said: text });
    await answer([unsent, text].filter(Boolean).join(" "));
  };

  const finish = () => {
    if (state.phase !== "listening") return;
    onMoment("send");
    void said(dictation.stop());
  };

  const listen = async () => {
    run += 1;
    const mine = run;
    set({ phase: "opening", said: "", line: null, nextId: null, isEmpty: false });
    onMoment("open");
    try {
      await dictation.start(chatId, finish, () => {
        if (deps.isHandsFree()) finish();
      });
      if (mine !== run) return;
      set({ phase: dictation.state()?.phase === "listening" ? "listening" : "idle" });
    } catch (problem) {
      if (mine === run) fail(problem, "words");
    }
  };

  /** Stops the voice. The story keeps what was heard of it. */
  const interrupt = () => {
    note();
    run += 1;
    player.stop();
    settling = deps.cut(last ?? {});
    const mine = run;
    // The next answer says it itself. Without one, someone still has to.
    settling.catch((problem) => {
      if (mine === run || isClosed) onProblem(problem);
    });
  };

  dictation.subscribe(() => {
    const words = dictation.state();
    if (words && (state.phase === "listening" || state.phase === "writing")) {
      if (words.phase === "failed" && state.phase === "listening") fail(words.problem, "words");
      else if (words.text !== state.said) set({ said: words.text });
    }
  });

  return {
    /** The one button: starts to listen, sends, or cuts in. */
    press() {
      player.unlock();
      const { phase } = state;
      if (phase === "listening") finish();
      else if (phase === "idle" || phase === "failed") {
        // Nobody cut in, so the story keeps an answer that couldn't be spoken.
        if (phase === "failed") dictation.cancel();
        void listen();
      } else if (phase === "thinking" || phase === "speaking") {
        onMoment("cut");
        interrupt();
        void listen();
      }
    },
    /** Takes back what is being said, or stops the answer without saying anything. */
    drop() {
      const { phase } = state;
      if (phase === "opening" || phase === "listening" || phase === "writing") {
        run += 1;
        dictation.cancel();
      } else if (phase === "thinking" || phase === "speaking") interrupt();
      else return;
      onMoment("discard");
      set({ phase: "idle", said: "", line: null, nextId: null });
    },
    retry() {
      if (state.phase !== "failed") return;
      player.unlock();
      if (failedAt === "words") {
        if (dictation.state()) void said(dictation.retry());
        else void listen();
        return;
      }
      interrupt();
      void answer(unsent);
    },
    /** The player couldn't go on. */
    failed(problem: unknown) {
      if (state.phase === "thinking" || state.phase === "speaking") fail(problem, "answer");
    },
    /** The story says who answers next. Later answers are written before the first is heard. */
    next(participantId: string) {
      if (state.phase !== "thinking" || state.nextId) return;
      set({ nextId: participantId });
    },
    /** Follows the voice. Call it for every frame. */
    tick() {
      if (state.phase !== "thinking" && state.phase !== "speaking") return undefined;
      const now = note();
      if (!now) return undefined;
      const { line, words, at, isOver } = now;
      if (reply !== line.messageId) {
        replyHeard();
        reply = line.messageId;
      }
      if (cues?.line !== line.id) {
        playCues(Number.POSITIVE_INFINITY);
        const mine = { line: line.id, left: [...line.cues] };
        cues = mine;
        void line.lateCues.then((late) => mine.left.push(...late));
      }
      const word = words[at];
      playCues(isOver ? Number.POSITIVE_INFINITY : word ? word.end - word.text.length : -1);
      if (state.line?.id !== line.id) {
        const isSame = state.line?.participantId === line.participantId;
        if (!isSame) onMoment(line.participantId ? "speaker" : "narrator");
        const { id, participantId } = line;
        const next = { id, participantId, words };
        const isShown = participantId !== null || deps.showsNarrator();
        set({
          phase: "speaking",
          line: next,
          // The narrator has the room alone.
          shown: isShown ? next : null,
          nextId: null,
        });
      }
      return now;
    },
    enter() {
      isClosed = false;
    },
    close() {
      isClosed = true;
      run += 1;
      const { phase } = state;
      player.close();
      dictation.cancel();
      // While it still waits for the last cut, the answer sees to its words itself.
      if (phase !== "thinking") keepWords();
    },
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type TalkStore = ReturnType<typeof createTalk>;
