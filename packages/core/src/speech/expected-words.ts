const LONGEST = 50;
const MOST_IN_A_TERM = 5;

/** A name as a service accepts it, or undefined for one that is really a note. */
export function term(name: string): string | undefined {
  const clean = name
    .replace(/[<>{}[\]\\*_"“”|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const isTerm =
    /\p{L}/u.test(clean) && clean.length <= LONGEST && clean.split(" ").length <= MOST_IN_A_TERM;
  return isTerm ? clean : undefined;
}

/** Words written with a capital in the middle of a sentence, which are nearly always names. */
function namesIn(text: string): string[] {
  const found: string[] = [];
  const names = /(?<=[\p{Ll}\p{N},;][ ]+)\p{Lu}[\p{L}'’-]*\p{L}(?: \p{Lu}[\p{L}'’-]*\p{L})*/gu;
  for (const [name] of text.matchAll(names)) {
    if (!/^I['’]/.test(name)) found.push(name.replace(/['’]s$/, ""));
  }
  return found;
}

/** Words to listen for, the surest first: who and what the story names, then what it mentions. */
export function expectedWords(input: {
  names: readonly string[];
  texts: readonly string[];
}): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  const add = (name: string) => {
    const word = term(name);
    if (!word || seen.has(word.toLowerCase())) return;
    seen.add(word.toLowerCase());
    words.push(word);
  };
  for (const name of input.names) add(name);
  const amount = new Map<string, number>();
  for (const name of input.texts.flatMap(namesIn)) amount.set(name, (amount.get(name) ?? 0) + 1);
  for (const [name] of [...amount].sort(([, a], [, b]) => b - a)) add(name);
  return words;
}
