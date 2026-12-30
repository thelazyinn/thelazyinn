import type { Sound } from "@thelazyinn/core";
import type { SoundLostError } from "../../lib/phoneSpeakers";
import type { OpenSpeaker, Speaker } from "../../lib/speaker";
import { createSamples } from "./samples";
import { createPauses, type Pause } from "./wordTimes";

/** The rate nearly every service speaks at, so its sound needs no conversion between pieces. */
const RATE = 24_000;
/** How much is asked for ahead of the voice. Anything more could be paid for and never heard. */
const AHEAD_SECONDS = 20;
/** Enough sound to hide the wait for the next piece. */
const PIECE_SECONDS = 0.25;
const PAUSE_BETWEEN = 0.12;

export type Reading = {
  /** What is read: a message, or a voice that is being tried. */
  id: string;
  phase: "loading" | "playing" | "paused";
};

/** The sound that is heard right now, and where in it the voice is, in seconds. */
export type Track = {
  sound: Sound;
  seconds: number;
  /** How much of it has arrived. All of it once `isWhole`. */
  length: number;
  isWhole: boolean;
  pauses: readonly Pause[];
};
type Heard = Omit<Track, "seconds"> & {
  pauses: Pause[];
  pieces: { at: number; from: number; length: number }[];
};

type Deps = {
  open: OpenSpeaker;
  onError: (error: unknown, id: string) => void;
};

/** Plays sound while it arrives, one reading at a time. */
export function createPlayer({ open, onError }: Deps) {
  let speaker: Speaker | undefined;
  let analyser: AnalyserNode | undefined;
  let state: Reading | null = null;
  let stopRun: (() => void) | undefined;
  let startedAt: number | undefined;
  let tracks: Heard[] = [];
  const listeners = new Set<() => void>();

  const set = (next: Reading | null) => {
    if (next?.id === state?.id && next?.phase === state?.phase) return;
    state = next;
    for (const listener of listeners) listener();
  };

  /** Browsers allow sound only after a press, so call this from one. */
  const unlock = () => {
    if (!speaker) {
      speaker = open({ sampleRate: RATE }, lost);
      analyser = speaker.context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      analyser.connect(speaker.out);
    }
    speaker.wake();
    return speaker.context;
  };

  const stop = () => {
    stopRun?.();
    stopRun = undefined;
    startedAt = undefined;
    tracks = [];
    set(null);
    speaker?.idle();
  };
  /** The next reading opens a new speaker. */
  const lost = (error: SoundLostError) => {
    const id = state?.id;
    speaker = undefined;
    analyser = undefined;
    stop();
    if (id !== undefined) onError(error, id);
  };

  const play = async (id: string, read: () => Promise<ReadableStream<Sound>>) => {
    stop();
    const audio = unlock();
    let isLive = true;
    let endsAt = 0;
    let isPlayingFrom: AudioBufferSourceNode | undefined;
    const sources = new Set<AudioBufferSourceNode>();
    let sounds: ReadableStreamDefaultReader<Sound> | undefined;
    let bytes: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const isPaused = () => state?.phase === "paused";
    stopRun = () => {
      isLive = false;
      for (const source of sources) source.stop();
      void bytes?.cancel().catch(() => undefined);
      void sounds?.cancel().catch(() => undefined);
    };
    set({ id, phase: "loading" });

    const schedule = (buffer: AudioBuffer, track: Heard) => {
      if (!analyser) return;
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      const at = Math.max(endsAt, audio.currentTime + 0.05);
      source.start(at);
      endsAt = at + buffer.duration;
      track.pieces.push({ at, from: track.length, length: buffer.duration });
      track.length += buffer.duration;
      startedAt ??= at;
      sources.add(source);
      isPlayingFrom = source;
      source.onended = () => {
        sources.delete(source);
        source.disconnect();
        // Nothing follows yet, so the voice waits for the service.
        if (isLive && isPlayingFrom === source && !isPaused()) set({ id, phase: "loading" });
      };
      if (!isPaused()) set({ id, phase: "playing" });
    };

    /** Resolves once less than this much sound is left to hear. */
    const until = (seconds: number) =>
      new Promise<void>((resolve) => {
        const look = () => {
          const left = endsAt - audio.currentTime;
          if (!isLive || (left <= seconds && !isPaused())) resolve();
          else setTimeout(look, Math.min(250, Math.max(20, (left - seconds) * 1000)));
        };
        look();
      });

    const hear = async (sound: Sound) => {
      const track: Heard = { sound, length: 0, isWhole: false, pauses: [], pieces: [] };
      const now = audio.currentTime;
      const heard = tracks.findLastIndex(({ pieces }) => pieces[0] && pieces[0].at <= now);
      tracks = [...tracks.slice(Math.max(0, heard)), track];
      bytes = sound.bytes.getReader();
      if (sound.kind === "file") {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        for (let next = await bytes.read(); !next.done; next = await bytes.read()) {
          parts.push(new Uint8Array(next.value));
        }
        if (!isLive) return;
        const whole = await new Blob(parts).arrayBuffer();
        const buffer = await audio.decodeAudioData(whole);
        if (!isLive) return;
        createPauses(buffer.sampleRate, track.pauses)(buffer.getChannelData(0));
        schedule(buffer, track);
        track.isWhole = true;
        return;
      }
      const { rate, channels } = sound;
      const samples = createSamples(channels);
      const listenForPauses = createPauses(rate, track.pauses);
      let waiting: Float32Array<ArrayBuffer>[][] = [];
      let frames = 0;
      const flush = () => {
        if (frames === 0 || !isLive) return;
        const buffer = audio.createBuffer(channels, frames, rate);
        let at = 0;
        for (const piece of waiting) {
          piece.forEach((list, channel) => {
            buffer.copyToChannel(list, channel, at);
          });
          at += piece[0]?.length ?? 0;
        }
        waiting = [];
        frames = 0;
        schedule(buffer, track);
      };
      for (let next = await bytes.read(); !next.done && isLive; next = await bytes.read()) {
        const piece = samples.add(next.value);
        waiting.push(piece);
        if (piece[0]) listenForPauses(piece[0]);
        frames += piece[0]?.length ?? 0;
        if (frames >= rate * PIECE_SECONDS) flush();
      }
      flush();
      track.isWhole = true;
    };

    try {
      const stream = await read();
      if (!isLive) {
        void stream.cancel().catch(() => undefined);
        return;
      }
      sounds = stream.getReader();
      for (let next = await sounds.read(); !next.done; next = await sounds.read()) {
        await hear(next.value);
        if (!isLive) return;
        endsAt += PAUSE_BETWEEN;
        await until(AHEAD_SECONDS);
        if (!isLive) return;
      }
      await until(0);
      if (isLive) stop();
    } catch (error) {
      // What arrived before is still heard to its end.
      await until(0);
      if (!isLive) return;
      stop();
      onError(error, id);
    }
  };

  return {
    play,
    stop,
    unlock,
    /** Lets go of the sound device. The next press opens it again. */
    close() {
      stop();
      speaker?.close();
      speaker = undefined;
      analyser = undefined;
    },
    pause() {
      if (!state || state.phase === "paused") return;
      speaker?.rest();
      set({ id: state.id, phase: "paused" });
    },
    resume() {
      if (state?.phase !== "paused") return;
      speaker?.wake();
      set({ id: state.id, phase: "playing" });
    },
    state: () => state,
    seconds: () =>
      speaker && startedAt !== undefined ? Math.max(0, speaker.context.currentTime - startedAt) : 0,
    /** What is heard now, or was heard last. Undefined before the first sound. */
    track(): Track | undefined {
      const now = speaker?.context.currentTime ?? 0;
      const track = tracks.findLast(({ pieces }) => pieces[0] && pieces[0].at <= now);
      const piece = track?.pieces.findLast(({ at }) => at <= now);
      if (!track || !piece) return undefined;
      const { sound, length, isWhole, pauses } = track;
      const seconds = piece.from + Math.min(piece.length, now - piece.at);
      return { sound, seconds, length, isWhole, pauses };
    },
    /** Fills `out` with how strong each pitch is right now, low to high. */
    pitches(out: Uint8Array<ArrayBuffer>) {
      if (analyser) analyser.getByteFrequencyData(out);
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
