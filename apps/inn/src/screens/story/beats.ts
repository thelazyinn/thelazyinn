export type Beat = {
  /** Milliseconds on, off, on… as `navigator.vibrate` takes them. */
  pattern: number[];
  /** How long to stay still afterwards, unless a stronger beat comes. */
  rest: number;
  weight: number;
};

const SENTENCE_END = /[.!?…]["'”’*_)\]]*(?:\s|$)/;
const CLAUSE_END = /[,;:—–]/;
const SILENT_UP_TO = 3;
const SWAY = [0, 70, 30, 100, 45];

const lettersIn = (word: string) => word.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** The beat for words that just appeared. Short words pass silently; longer ones tap harder and hold the quiet longer. */
export function beatFor(added: string, step: number): Beat | null {
  const words = added.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  if (/\n\s*\n/.test(added)) return { pattern: [11, 50, 6], rest: 520, weight: 3 };
  if (SENTENCE_END.test(added)) return { pattern: [9, 45, 4], rest: 420, weight: 2 };
  if (CLAUSE_END.test(added)) return { pattern: [6], rest: 340, weight: 1 };
  const letters = Math.min(12, Math.max(...words.map(lettersIn)));
  if (letters <= SILENT_UP_TO) return null;
  return {
    pattern: [Math.round(2 + letters * 0.65)],
    rest: 220 + letters * 14 + (SWAY[step % SWAY.length] ?? 0),
    weight: 0,
  };
}
