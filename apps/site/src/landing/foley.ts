/** Writing in pencil, worked out sample by sample so the words can keep time with it. */

const between = (low: number, high: number) => low + Math.random() * (high - low);

/** Lets through what is near a pitch that may change from sample to sample. */
const band = (rate: number, width: number) => {
  let low = 0;
  let mid = 0;
  return (input: number, pitch: number) => {
    const f = 2 * Math.sin((Math.PI * Math.min(pitch, rate / 7)) / rate);
    low += f * mid;
    mid += f * (input - low - width * mid);
    return mid * width;
  };
};
const soften = (rate: number, pitch: number) => {
  const share = 1 - Math.exp((-2 * Math.PI * pitch) / rate);
  let now = 0;
  return (input: number) => {
    now += share * (input - now);
    return now;
  };
};
const level = (samples: Float32Array<ArrayBuffer>, peak: number) => {
  let most = 0;
  for (const one of samples) most = Math.max(most, Math.abs(one));
  if (most > 0)
    for (let i = 0; i < samples.length; i += 1) samples[i] = ((samples[i] ?? 0) / most) * peak;
  return samples;
};

export type Stroke = { at: number; length: number; press: number; pitch: number };

/** Plans how a line is written: the pencil's strokes, and when each letter is on the paper, in seconds. */
export function handwriting(text: string): {
  strokes: Stroke[];
  letters: number[];
  length: number;
} {
  const strokes: Stroke[] = [];
  const letters: number[] = [];
  let at = 0.04;
  for (const word of text.split(/(?<= )/)) {
    const count = word.trimEnd().length;
    for (let i = 0; i < count; i += 2) {
      const size = Math.min(2, count - i);
      const length = size * between(0.036, 0.054);
      strokes.push({
        at,
        length: length * 0.92,
        press: between(0.5, 1),
        pitch: between(850, 1300),
      });
      for (let j = 1; j <= size; j += 1) letters.push(at + (length * j) / size);
      at += length;
    }
    if (/[.,!?:]$/.test(word.trimEnd())) at += 0.13;
    else at += between(0.035, 0.06);
    if (word.endsWith(" ")) letters.push(at);
  }
  return { strokes, letters, length: at };
}

/** The sound of those strokes: each speeds up and slows down over the tooth of the paper. */
export function pencil(rate: number, strokes: Stroke[]): Float32Array<ArrayBuffer> {
  const last = strokes.at(-1);
  const out = new Float32Array(Math.ceil(rate * ((last ? last.at + last.length : 0) + 0.05)));
  const lead = band(rate, 0.9);
  const desk = band(rate, 0.5);
  const tooth = soften(rate, 140);
  const dull = soften(rate, 2600);
  for (const { at, length, press, pitch } of strokes) {
    const first = Math.floor(at * rate);
    const count = Math.floor(length * rate);
    for (let i = 0; i < count && first + i < out.length; i += 1) {
      const speed = Math.sin((Math.PI * i) / count) ** 1.3;
      const grain = 0.55 + Math.min(Math.abs(tooth(between(-1, 1))) * 9, 0.9);
      const rub = between(-1, 1) * speed * press * grain;
      out[first + i] = dull(lead(rub, pitch + 700 * speed) + desk(rub, 330) * 0.7);
    }
  }
  return level(out, 1);
}
