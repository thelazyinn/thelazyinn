import { speakable } from "./words.js";

/** One line of a spoken reply. */
export type SpokenLine = {
  isNarrator: boolean;
  /** What the person hears, and sees while a character says it. */
  shown: string;
  /** What goes to the voice: the same with the sounds it can make, such as `<laugh>`. */
  spoken: string;
  feeling: string;
};

export type LineNames = {
  /** What the speaker may be called. */
  own: readonly string[];
  /** Everyone else in the story. Their lines belong to a turn of their own. */
  others: readonly string[];
  /** The sounds the voice can make. */
  noises: readonly string[];
};

const LABEL = /^[\s>*_#-]*([^:[\]\n]{1,60}?)[\s*_]*:[\s*_]*/;
const FEELING = /^\s*[[(]([^\])\n]{1,80})[\])]\s*/;
const TAG = /\[[^\]\n]*\]|<[^>\n]*>/g;
const QUOTES = /^["“”«]+|["“”»]+$/g;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isIn = (name: string, names: readonly string[]) => names.some((one) => same(one, name));

/** Reads a reply that was asked for as lines. While it is being written, only whole lines count. */
export function readLines(raw: string, isDone: boolean, names: LineNames): SpokenLine[] {
  const rows = raw.split("\n");
  if (!isDone) rows.pop();
  const lines: SpokenLine[] = [];
  let carried = "";
  for (const row of rows) {
    let rest = row.trim();
    if (!rest) continue;
    let isNarrator = false;
    const label = LABEL.exec(rest);
    const name = label?.[1] ?? "";
    if (label && isIn(name, ["scene", "narrator"])) isNarrator = true;
    // The rest was written for someone else, who gets to answer for themselves.
    else if (label && isIn(name, names.others) && !isIn(name, names.own)) break;
    if (label && (isNarrator || isIn(name, names.own))) rest = rest.slice(label[0].length);
    let feeling = carried;
    carried = "";
    const mark = FEELING.exec(rest);
    if (mark?.[1] && !names.noises.includes(mark[0].trim())) {
      feeling = mark[1].trim();
      rest = rest.slice(mark[0].length);
    }
    // A character only talks here, so what stands between stars is something they do.
    if (!isNarrator) rest = rest.replace(/\*[^*]+\*/g, " ");
    const clean = (keep: readonly string[]) =>
      rest
        .replace(TAG, (tag) => (keep.includes(tag) ? tag : " "))
        .replace(/[*_`#]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(QUOTES, "")
        .trim();
    const shown = clean([]);
    if (!/[\p{L}\p{N}]/u.test(shown)) {
      carried = feeling;
      continue;
    }
    lines.push({ isNarrator, shown, spoken: clean(names.noises), feeling });
  }
  if (isDone && lines.length === 0) {
    const text = speakable(raw);
    if (text) lines.push({ isNarrator: false, shown: text, spoken: text, feeling: "" });
  }
  return lines;
}

/** The lines as the story keeps them, so they read like any other reply. */
export const storyText = (lines: readonly SpokenLine[]): string =>
  lines.map(({ isNarrator, shown }) => (isNarrator ? shown : `"${shown}"`)).join("\n\n");

/**
 * What is left when the person cut in: everything before line `at`, and `heard` characters of it.
 * Null when nothing was heard.
 */
export function cutLines(
  lines: readonly SpokenLine[],
  at: number,
  heard: number,
): SpokenLine[] | null {
  const line = lines[at];
  const kept = lines.slice(0, at);
  if (line && heard >= line.shown.length) kept.push(line);
  else if (line) {
    const start = line.shown.slice(0, heard).replace(/[^\p{L}\p{N}]+$/u, "");
    if (start) kept.push({ ...line, shown: `${start}\u2014` });
  }
  return kept.length > 0 ? kept : null;
}
