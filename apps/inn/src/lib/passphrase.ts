import { WORDS } from "./words";

const KNOWN = new Set(WORDS);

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

/**
 * The app used to suggest six listed words, so a password made of them reads the same however it was typed: spaces, commas, capitals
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
