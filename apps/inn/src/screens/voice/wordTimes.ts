import type { WordTime } from "@thelazyinn/core";

export type Pause = { from: number; to: number };
export type SpokenWord = {
  text: string;
  /** Whether a space comes before it. */
  isApart: boolean;
  /** Where it ends in the line. */
  end: number;
};

const STEP = 0.02;
const SILENT = 0.012;
const SHORTEST_PAUSE = 0.12;

/** Notes the pauses in a voice while its sound arrives. */
export function createPauses(rate: number, pauses: Pause[]) {
  const size = Math.max(1, Math.round(rate * STEP));
  let power = 0;
  let count = 0;
  let steps = 0;
  let quietFrom: number | undefined = 0;
  let open: Pause | undefined;
  return (samples: Float32Array) => {
    for (const sample of samples) {
      power += sample * sample;
      count += 1;
      if (count < size) continue;
      const isQuiet = Math.sqrt(power / count) < SILENT;
      const now = ((steps + 1) * size) / rate;
      if (isQuiet) {
        quietFrom ??= (steps * size) / rate;
        if (open) open.to = now;
        else if (now - quietFrom >= SHORTEST_PAUSE) {
          open = { from: quietFrom, to: now };
          pauses.push(open);
        }
      } else {
        quietFrom = undefined;
        open = undefined;
      }
      steps += 1;
      power = 0;
      count = 0;
    }
  };
}

const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff]/;

export function wordsOf(line: string): SpokenWord[] {
  const words: SpokenWord[] = [];
  for (const found of line.matchAll(/\S+/g)) {
    const [text] = found;
    // Chinese and Japanese have no spaces, so they come in two characters at a time.
    const pieces = UNSPACED.test(text) ? (text.match(/..?/gu) ?? [text]) : [text];
    let end = found.index;
    pieces.forEach((piece, index) => {
      end += piece.length;
      words.push({ text: piece, isApart: index === 0 && words.length > 0, end });
    });
  }
  return words;
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** How long a word takes to say, and the breath after it, in letters. */
const weigh = ({ text, isApart }: SpokenWord) => ({
  word:
    Math.max(1, UNSPACED.test(text) ? text.length * 2.4 : letters(text).length) +
    (isApart ? 0.6 : 0),
  breath: /[.!?…。！？]["'”’)]*$/.test(text) ? 7 : /[,;:—–、，]["'”’)]*$/.test(text) ? 4 : 0,
});

/** Letters a second, until a voice has shown its own pace. */
export const USUAL_PACE = 15;

export const paceOf = (words: readonly SpokenWord[], seconds: number): number => {
  const all = words.map(weigh).reduce((sum, { word, breath }) => sum + word + breath, 0);
  return seconds > 0 ? Math.min(30, Math.max(7, all / seconds)) : USUAL_PACE;
};

type Sounding = {
  length: number;
  isWhole: boolean;
  pauses: readonly Pause[];
  /** What the service said, when it says anything. */
  told?: readonly WordTime[];
  pace?: number;
};

/** When each word starts, in seconds: what the service said, or else worked out from the sound. */
export function startsOf(words: readonly SpokenWord[], sounding: Sounding): number[] {
  const guessed = guess(words, sounding);
  const { told } = sounding;
  if (!told?.length) return guessed;
  let all = "";
  const starts: number[] = [];
  for (const { text, start } of told) {
    const said = letters(text);
    all += said;
    for (let at = 0; at < said.length; at += 1) starts.push(start);
  }
  let from = 0;
  let shift = 0;
  let last = 0;
  return words.map(({ text }, index) => {
    const wanted = letters(text);
    const at = wanted ? all.indexOf(wanted, from) : -1;
    // Far ahead means that it matched some other word.
    if (at >= 0 && at - from < 40) {
      from = at + wanted.length;
      last = Math.max(last, starts[at] ?? last);
      shift = last - (guessed[index] ?? last);
    } else last = Math.max(last, (guessed[index] ?? last) + shift);
    return last;
  });
}

function guess(
  words: readonly SpokenWord[],
  { length, isWhole, pauses, pace = USUAL_PACE }: Sounding,
): number[] {
  const weights = words.map(weigh);
  const total = weights.reduce((sum, { word, breath }) => sum + word + breath, 0);
  const lead = pauses[0]?.from === 0 ? pauses[0].to : 0;
  const tail = pauses.at(-1);
  const end = !isWhole
    ? Math.max(length, lead + total / pace)
    : tail && tail.from > 0 && tail.to >= length - 0.06
      ? tail.from
      : length;
  const inner = pauses.filter(({ from, to }) => from > lead && to < end);

  /** Places where the text and the voice agree: before word `at`, the voice paused. */
  const ties: { at: number; from: number; to: number }[] = [];
  const closing = weights.at(-1)?.breath ?? 0;
  const rate = (end - lead) / Math.max(1, total - closing);
  let said = 0;
  let used = 0;
  let late = 0;
  weights.forEach(({ word, breath }, index) => {
    said += word;
    if (breath > 0 && index < weights.length - 1) {
      const expected = lead + said * rate + late;
      const reach = Math.max(0.45, (end - lead) * 0.12);
      let best = -1;
      for (let one = used; one < inner.length; one += 1) {
        const off = Math.abs((inner[one]?.from ?? 0) - expected);
        if (off < reach && (best < 0 || off < Math.abs((inner[best]?.from ?? 0) - expected))) {
          best = one;
        }
      }
      const pause = inner[best];
      if (pause) {
        ties.push({ at: index + 1, ...pause });
        used = best + 1;
        late += pause.from - expected;
      }
    }
    said += breath;
  });

  const starts: number[] = [];
  let first = 0;
  let from = lead;
  for (const tie of [...ties, { at: words.length, from: end, to: end }]) {
    const part = weights.slice(first, tie.at);
    const size = part.reduce(
      (sum, { word, breath }, index) => sum + word + (index < part.length - 1 ? breath : 0),
      0,
    );
    let done = 0;
    for (const { word, breath } of part) {
      starts.push(from + (done / Math.max(1, size)) * Math.max(0, tie.from - from));
      done += word + breath;
    }
    first = tie.at;
    from = tie.to;
  }
  return starts;
}
