const FENCE = /```[\s\S]*?(?:```|$)/g;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const QUOTED = /“([^”]+)”?|«([^»]+)»?|„([^“”]+)[“”]?|「([^」]+)」?|"([^"]+)"?/g;

export const quotesIn = (text: string): string[] =>
  [...text.matchAll(QUOTED)].map((found) => found.slice(1).find(Boolean) ?? "");

/** What is said in one paragraph. Without quotation marks, only *actions* tell the rest apart. */
function dialogueOf(paragraph: string): string {
  const said = quotesIn(paragraph);
  if (said.length > 0) return said.join(" ");
  if (!/\*[^*\s][^*]*\*/.test(paragraph)) return "";
  return paragraph.replace(/(\*{1,3})[^*]+\1/g, " ");
}

/** Text as a person would read it out, without the marks that only style it. */
export function speakable(
  text: string,
  options: { onlyDialogue?: boolean; names?: readonly string[] } = {},
): string {
  const names = (options.names ?? []).filter(Boolean).map(escaped);
  const speaker =
    names.length > 0 ? new RegExp(`^\\s*[*_]*(?:${names.join("|")})[*_]*:[*_]*\\s*`, "i") : null;
  return text
    .replace(FENCE, "\n")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .split(/\n+/)
    .map((line) => {
      if (/^\s*([-*_=~]\s*){3,}$/.test(line) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line)) return "";
      let words = line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+[.)]\s+)+/, "");
      if (speaker) words = words.replace(speaker, "");
      if (options.onlyDialogue) words = dialogueOf(words);
      return words
        .replace(/\|/g, ", ")
        .replace(/`+/g, "")
        .replace(/~~/g, "")
        .replace(/\*+/g, "")
        .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")
        .replace(/\s+/g, " ")
        .trim();
    })
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join("\n\n");
}

const count = (text: string, mark: RegExp) => text.match(mark)?.length ?? 0;

/** Whether a cut here would leave a quotation or an *action* open. */
const isWhole = (text: string) =>
  count(text, /\*/g) % 2 === 0 &&
  count(text, /"/g) % 2 === 0 &&
  count(text, /“/g) === count(text, /”/g) &&
  count(text, /«/g) === count(text, /»/g);

const SHORTENED = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|etc|e\.g|i\.e|No)\.$/i;
const ENDS = /[.!?…]+["'”’»*_)\]]*(?=\s|$)|[。！？]+["”」』*]*|\n+/g;

/** Places where one sentence or paragraph ends, counted from `from`. */
function endsIn(text: string, from: number, isDone: boolean): { end: number; isWhole: boolean }[] {
  const rest = text.slice(from);
  const found: { end: number; isWhole: boolean }[] = [];
  for (const match of rest.matchAll(ENDS)) {
    const end = match.index + match[0].length;
    const isBreak = match[0].startsWith("\n");
    // The next piece could still belong to this sentence, as in "3." and "5".
    if (!isBreak && end === rest.length && !isDone) continue;
    const piece = rest.slice(0, end);
    if (count(piece, /```/g) % 2 === 1) continue;
    if (!isBreak && SHORTENED.test(piece)) continue;
    found.push({ end, isWhole: isBreak || isWhole(piece) });
  }
  return found;
}

export type CutSize = { least: number; most: number };

/**
 * Where the next stretch to read ends, or null to wait for more text. The first is short so that
 * the voice starts soon; the later ones are longer so that it sounds like one telling.
 */
export function nextCut(
  text: string,
  from: number,
  { least, most }: CutSize,
  isDone: boolean,
): number | null {
  const length = text.length - from;
  if (length <= 0) return null;
  if (isDone && length <= most) {
    const first = endsIn(text, from, true).find((one) => one.isWhole && one.end >= least);
    // A long piece is still cut when the caller wants to start soon.
    return from + (first && most <= FIRST.most && length - first.end > least ? first.end : length);
  }
  const all = endsIn(text, from, isDone).filter(({ end }) => end <= most);
  const whole = all.filter((one) => one.isWhole && one.end >= least);
  const chosen = most <= FIRST.most ? whole[0] : whole.at(-1);
  if (chosen) return from + chosen.end;
  if (length <= most) return null;
  const any = all.at(-1);
  if (any) return from + any.end;
  const space = text.slice(from, from + most).lastIndexOf(" ");
  return from + (space > 0 ? space + 1 : most);
}

export const FIRST: CutSize = { least: 40, most: 240 };
export const LATER: CutSize = { least: 200, most: 700 };

/**
 * Where to go on when the text was changed under the reader: after the last sentence that was
 * read if it is still there, else from the sentence in which the change begins.
 */
export function placeAfterChange(old: string, at: number, now: string): number {
  let same = 0;
  while (same < at && same < now.length && old[same] === now[same]) same += 1;
  if (same >= at) return at;
  const read = old.slice(0, at).trimEnd();
  const ends = endsIn(read, 0, true).map(({ end }) => end);
  const lastStart = ends.filter((end) => end < read.length).at(-1) ?? 0;
  const last = read.slice(lastStart).trim();
  if (last.length >= 8) {
    const found = now.indexOf(last);
    if (found >= 0) return found + last.length;
  }
  return (
    endsIn(now, 0, true)
      .map(({ end }) => end)
      .filter((end) => end <= same)
      .at(-1) ?? 0
  );
}
