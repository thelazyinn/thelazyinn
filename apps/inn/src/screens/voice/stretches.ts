/** Speech models listen at this rate, so anything finer only makes the upload bigger. */
export const RATE = 16_000;

const FRAME = RATE * 0.03;
/** Kept in front of the first word, so its beginning isn't cut off. */
const LEAD = RATE * 0.3;
/** A pause ends a stretch: a long one early on, a short one once much has been said. */
const LONG_PAUSE = RATE * 1.4;
const SHORT_PAUSE = RATE * 0.5;
const SHORT_PAUSE_AFTER = RATE * 14;
const EARLIEST = RATE * 2.5;
/** Long enough to mean that someone has finished talking. */
const SILENCE = RATE * 1.8;
/** Without any pause at all. */
const LATEST = RATE * 45;

const QUIETEST_VOICE = 0.004;
const LOUDEST_ROOM = 0.03;

/** Brings sound down to `RATE`, whatever the microphone gives. */
export function createDownsampler(from: number) {
  const step = from / RATE;
  let sum = 0;
  let count = 0;
  let at = 0;
  return (samples: Float32Array): Float32Array => {
    if (from <= RATE) return samples;
    const out: number[] = [];
    for (const sample of samples) {
      sum += sample;
      count += 1;
      at += 1;
      if (at >= step) {
        out.push(sum / count);
        at -= step;
        sum = 0;
        count = 0;
      }
    }
    return Float32Array.from(out);
  };
}

/**
 * Cuts speech into stretches at its pauses, so words appear while the person goes on talking.
 * Stretches without a voice are dropped, since models make words up for silence.
 */
export function createStretches(
  onStretch: (samples: Float32Array) => void,
  /** Called once each time the person has spoken and then stopped for a while. */
  onSilence?: () => void,
) {
  let held: Float32Array[] = [];
  let size = 0;
  let rest = new Float32Array(0);
  let room = 0.002;
  let hasVoice = false;
  let quiet = 0;
  let silence = Number.POSITIVE_INFINITY;

  const cut = () => {
    if (hasVoice) {
      const all = new Float32Array(size);
      let at = 0;
      for (const frame of held) {
        all.set(frame, at);
        at += frame.length;
      }
      onStretch(all);
    }
    held = [];
    size = 0;
    quiet = 0;
    hasVoice = false;
  };

  const take = (frame: Float32Array) => {
    let power = 0;
    for (const sample of frame) power += sample * sample;
    const loud = Math.sqrt(power / frame.length);
    // Follows the room down at once and up slowly, so a voice doesn't count as the room.
    room = loud < room ? loud : room * 1.001;
    const isVoice = loud > Math.min(LOUDEST_ROOM, Math.max(QUIETEST_VOICE, room * 2.5));
    if (isVoice) silence = 0;
    else if (silence < SILENCE && silence + frame.length >= SILENCE) onSilence?.();
    if (!isVoice) silence += frame.length;
    held.push(frame);
    size += frame.length;
    if (isVoice) {
      hasVoice = true;
      quiet = 0;
    } else quiet += frame.length;
    if (!hasVoice) {
      while (size > LEAD) size -= held.shift()?.length ?? size;
      return;
    }
    const isPause = quiet >= (size >= SHORT_PAUSE_AFTER ? SHORT_PAUSE : LONG_PAUSE);
    if ((isPause && size >= EARLIEST) || size >= LATEST) cut();
  };

  return {
    add(samples: Float32Array) {
      const all = new Float32Array(rest.length + samples.length);
      all.set(rest);
      all.set(samples, rest.length);
      let at = 0;
      for (; at + FRAME <= all.length; at += FRAME) take(all.slice(at, at + FRAME));
      rest = all.slice(at);
    },
    /** Hands over what is left. */
    end: cut,
  };
}

/** A WAV file with one channel of 16-bit sound. */
export function toWav(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const word = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at);
  word(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => {
    view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
  });
  return bytes;
}
