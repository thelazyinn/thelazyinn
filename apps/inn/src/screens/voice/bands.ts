/** How strong a voice is in each of three ranges, low to high, 0 to 1. */
export type Bands = Float32Array;
export const BANDS = 3;

/** Splits what an `AnalyserNode` hears into the three ranges that make up a voice. */
export function bandsOf(pitches: Uint8Array, out: Bands) {
  const ranges = [
    [1, 7],
    [7, 20],
    [20, 55],
  ] as const;
  ranges.forEach(([from, to], band) => {
    let sum = 0;
    for (let at = from; at < to; at += 1) sum += pitches[at] ?? 0;
    out[band] = Math.min(1, (sum / (to - from) / 255) ** 1.5 * (1.25 + band * 0.55));
  });
}
