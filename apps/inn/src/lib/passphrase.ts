import { WORDS } from "./words";

const WORD_COUNT = 6;
const KNOWN = new Set(WORDS);

/** A number below `limit`, without the bias of `%` on a random number. */
function below(limit: number): number {
  const cap = 0x1_0000_0000 - (0x1_0000_0000 % limit);
  const one = new Uint32Array(1);
  do crypto.getRandomValues(one);
  while ((one[0] as number) >= cap);
  return (one[0] as number) % limit;
}

/** The ways run-together letters split into listed words, counted up to two. */
function splits(letters: string): string[][] {
  const found: string[][][] = Array.from({ length: letters.length + 1 }, () => []);
  found[0] = [[]];
  for (let end = 1; end <= letters.length; end++) {
    for (let length = 3; length <= 5 && length <= end; length++) {
      const word = letters.slice(end - length, end);
      if (!KNOWN.has(word)) continue;
      for (const before of found[end - length] as string[][]) {
        if ((found[end] as string[][]).length < 2)
          (found[end] as string[][]).push([...before, word]);
      }
    }
  }
  return found[letters.length] as string[][];
}

/** Six common words, about 62 bits, one way to read them even without dashes: `oak-fern-lamp-seal-moth-gold`. */
export function generatePassphrase(): string {
  for (;;) {
    const words = Array.from({ length: WORD_COUNT }, () => WORDS[below(WORDS.length)] as string);
    if (new Set(words).size === WORD_COUNT && splits(words.join("")).length === 1) {
      return words.join("-");
    }
  }
}

/**
 * A passphrase made of listed words reads the same however it was typed: spaces, commas, capitals
 * or no gap at all. Anything else is left exactly as typed. Used wherever a passphrase is set or
 * entered, so both ends agree.
 */
export function normalizePassphrase(typed: string): string {
  const lower = typed.trim().toLowerCase();
  const parts = lower.split(/[\s,.;:_-]+/).filter(Boolean);
  if (parts.length > 1 && parts.every((part) => KNOWN.has(part))) return parts.join("-");
  if (parts.length === 1 && /^[a-z]+$/.test(lower)) {
    const [only, other] = splits(lower);
    if (only && only.length > 1 && !other) return only.join("-");
  }
  return typed;
}
