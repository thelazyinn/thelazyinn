import { createStretches, RATE, toWav } from "./stretches";

export type Dictating = {
  phase: "starting" | "listening" | "writing" | "failed";
  /** What has been written down so far. */
  text: string;
  /** Why it failed. */
  problem?: unknown;
};

export type Microphone = {
  pitches: (out: Uint8Array<ArrayBuffer>) => void;
  close: () => void;
};

type Deps = {
  /** `onSamples` gets sound at `RATE`. `onLost` is called when the microphone goes away. */
  open: (onSamples: (samples: Float32Array) => void, onLost: () => void) => Promise<Microphone>;
  write: (chatId: string, sound: Uint8Array, seconds: number) => Promise<string>;
  /** Whether the person has left the app. */
  isHidden: () => boolean;
};

type Part = { sound: Uint8Array | null; seconds: number; text: string };

const UNSPACED = /[\u3000-\u30ff\u3400-\u9fff]$/;
export const joinWords = (before: string, after: string): string =>
  !before || !after || /\s$/.test(before) || UNSPACED.test(before)
    ? before + after
    : `${before} ${after}`;

/** Records speech and has it written down stretch by stretch, one dictation at a time. */
export function createDictation({ open, write, isHidden }: Deps) {
  let state: Dictating | null = null;
  let run: { chatId: string; parts: Part[]; work: Promise<void>; isLive: boolean } | undefined;
  let stretches: ReturnType<typeof createStretches> | undefined;
  let microphone: Microphone | undefined;
  const listeners = new Set<() => void>();

  const set = (next: Dictating | null) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const closeMicrophone = () => {
    microphone?.close();
    microphone = undefined;
    // Recordings only ever live here, so ending the stretch is all there is to clean up.
    stretches?.end();
    stretches = undefined;
  };

  const textOf = (parts: readonly Part[]) =>
    parts.reduce((text, part) => joinWords(text, part.text), "");

  /** Writes down whatever is waiting, in order. Stops at the first stretch that fails. */
  const writeAll = async (mine: NonNullable<typeof run>) => {
    for (const part of mine.parts) {
      if (!part.sound || !mine.isLive || state?.phase === "failed") continue;
      try {
        const text = await write(mine.chatId, part.sound, part.seconds);
        part.sound = null;
        part.text = text;
        if (mine.isLive && state) set({ ...state, text: textOf(mine.parts) });
      } catch (problem) {
        if (!mine.isLive || !state) return;
        set({ phase: "failed", text: state.text, problem });
        closeMicrophone();
      }
    }
  };
  const goOn = (mine: NonNullable<typeof run>) => {
    mine.work = mine.work.then(() => writeAll(mine));
    return mine.work;
  };

  const cancel = () => {
    if (run) run.isLive = false;
    run = undefined;
    closeMicrophone();
    if (state) set(null);
  };

  /** The words, or undefined when it failed or was left in the meantime. */
  const finish = async (mine: NonNullable<typeof run>): Promise<string | undefined> => {
    set({ phase: "writing", text: textOf(mine.parts) });
    await goOn(mine);
    if (!mine.isLive || state?.phase !== "writing") return undefined;
    run = undefined;
    set(null);
    return textOf(mine.parts);
  };

  return {
    /** Fails when the microphone can't be used. */
    async start(chatId: string, onLost: () => void, onSilence?: () => void) {
      cancel();
      const mine: NonNullable<typeof run> = {
        chatId,
        parts: [],
        work: Promise.resolve(),
        isLive: true,
      };
      run = mine;
      const cutter = createStretches((samples) => {
        const seconds = samples.length / RATE;
        mine.parts.push({ sound: toWav(samples), seconds, text: "" });
        if (mine.isLive) void goOn(mine);
      }, onSilence);
      set({ phase: "starting", text: "" });
      try {
        const opened = await open(
          (samples) => {
            if (mine.isLive && state?.phase === "listening") cutter.add(samples);
          },
          () => {
            if (mine.isLive && state?.phase === "listening") onLost();
          },
        );
        if (!mine.isLive) {
          opened.close();
          return;
        }
        // They left while it was opening, so nothing would stop it again.
        if (isHidden()) {
          opened.close();
          cancel();
          return;
        }
        microphone = opened;
        stretches = cutter;
        set({ phase: "listening", text: "" });
      } catch (error) {
        if (!mine.isLive) return;
        cancel();
        throw error;
      }
    },
    /** Ends the recording and waits for the last words. */
    async stop(): Promise<string | undefined> {
      if (!run || state?.phase !== "listening") return undefined;
      closeMicrophone();
      return finish(run);
    },
    /** Sends what failed once more. */
    async retry(): Promise<string | undefined> {
      if (!run || state?.phase !== "failed") return undefined;
      return finish(run);
    },
    cancel,
    state: () => state,
    pitches(out: Uint8Array<ArrayBuffer>) {
      if (microphone) microphone.pitches(out);
      else out.fill(0);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
