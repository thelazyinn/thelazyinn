import { openSpeaker, type Speaker } from "../../lib/speaker";
import type { Moment } from "./talkStore";

type Note = {
  /** Where the pitch starts and where it glides to. */
  from: number;
  to: number;
  at?: number;
  /** How long it swells, and how long it fades. */
  rise: number;
  fade: number;
  loud: number;
};

/**
 * Low, round notes that glide like drops of water. Each swells before it fades, so none of them
 * clicks, and nothing is high enough to sting.
 */
const SOUNDS: Record<Moment, readonly Note[]> = {
  open: [
    { from: 262, to: 330, rise: 0.05, fade: 0.32, loud: 0.5 },
    { from: 392, to: 440, at: 0.09, rise: 0.05, fade: 0.42, loud: 0.34 },
  ],
  send: [
    { from: 392, to: 349, rise: 0.04, fade: 0.26, loud: 0.4 },
    { from: 294, to: 247, at: 0.08, rise: 0.05, fade: 0.4, loud: 0.42 },
  ],
  discard: [{ from: 262, to: 185, rise: 0.05, fade: 0.34, loud: 0.38 }],
  speaker: [
    { from: 165, to: 311, rise: 0.045, fade: 0.24, loud: 0.5 },
    { from: 466, to: 494, at: 0.1, rise: 0.06, fade: 0.36, loud: 0.13 },
  ],
  narrator: [
    { from: 147, to: 147, rise: 0.4, fade: 1.1, loud: 0.26 },
    { from: 220, to: 221, at: 0.08, rise: 0.45, fade: 1.1, loud: 0.18 },
    { from: 330, to: 331, at: 0.18, rise: 0.5, fade: 1, loud: 0.1 },
  ],
  cut: [{ from: 220, to: 131, rise: 0.03, fade: 0.22, loud: 0.5 }],
  rest: [{ from: 311, to: 208, rise: 0.06, fade: 0.36, loud: 0.26 }],
  problem: [
    { from: 233, to: 220, rise: 0.06, fade: 0.34, loud: 0.4 },
    { from: 185, to: 175, at: 0.16, rise: 0.06, fade: 0.5, loud: 0.4 },
  ],
};
const VOLUME = 0.2;
/** The longest of them, with its echo. */
const OVER_AFTER = 4_000;

/** The taps that go with them, in milliseconds on, off, on. */
export const TAPS: Record<Moment, number[]> = {
  open: [8, 60, 5],
  send: [6, 50, 10],
  discard: [5],
  speaker: [4, 40, 9],
  narrator: [3, 90, 4, 90, 5],
  cut: [14],
  rest: [4],
  problem: [12, 70, 12],
};

/** A small room around the notes, so they don't sound dry. */
function roomFor(context: AudioContext): ConvolverNode {
  const length = Math.round(context.sampleRate * 1.1);
  const echo = context.createBuffer(2, length, context.sampleRate);
  for (const side of [0, 1]) {
    const out = echo.getChannelData(side);
    let smooth = 0;
    for (let at = 0; at < length; at += 1) {
      smooth += (Math.random() * 2 - 1 - smooth) * 0.18;
      out[at] = smooth * (1 - at / length) ** 3.2;
    }
  }
  const room = context.createConvolver();
  room.buffer = echo;
  return room;
}

export function createTalkSounds() {
  let speaker: Speaker | undefined;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let into: GainNode | undefined;
  const open = () => {
    speaker = openSpeaker(undefined, () => {
      speaker = undefined;
    });
    const { context, out } = speaker;
    const soften = context.createBiquadFilter();
    soften.type = "lowpass";
    soften.frequency.value = 1100;
    soften.Q.value = 0.3;
    into = context.createGain();
    into.gain.value = VOLUME;
    const room = roomFor(context);
    const far = context.createGain();
    far.gain.value = 0.55;
    into.connect(soften);
    soften.connect(out);
    soften.connect(room).connect(far).connect(out);
    return speaker;
  };
  return {
    play(moment: Moment) {
      const { context: audio, wake, idle } = speaker ?? open();
      if (!into) return;
      wake();
      clearTimeout(quiet);
      quiet = setTimeout(idle, OVER_AFTER);
      for (const { from, to, at = 0, rise, fade, loud } of SOUNDS[moment]) {
        const start = audio.currentTime + 0.01 + at;
        const end = start + rise + fade;
        const swell = audio.createGain();
        swell.gain.setValueAtTime(0, start);
        swell.gain.linearRampToValueAtTime(loud, start + rise);
        swell.gain.setTargetAtTime(0, start + rise, fade / 4);
        swell.connect(into);
        // A quiet octave above gives the note a body.
        for (const [times, share] of [
          [1, 1],
          [2, 0.12],
        ] as const) {
          const tone = audio.createOscillator();
          const part = audio.createGain();
          part.gain.value = share;
          tone.frequency.setValueAtTime(from * times, start);
          tone.frequency.exponentialRampToValueAtTime(to * times, start + rise + fade * 0.35);
          tone.connect(part).connect(swell);
          tone.start(start);
          tone.stop(end + 0.2);
        }
      }
    },
    close() {
      clearTimeout(quiet);
      speaker?.close();
      speaker = undefined;
    },
  };
}
