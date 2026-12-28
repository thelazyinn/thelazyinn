import { type Cue, takeCues, withoutHalfCue, writeCue } from "../sounds/cues.js";
import { speakable } from "./words.js";

/** One line of a spoken reply. */
export type SpokenLine = {
  isNarrator: boolean;
  /** What the person hears, and sees while a character says it. */
  shown: string;
  /** What goes to the voice: the same with the sounds it can make, such as `<laugh>`. */
  spoken: string;
  feeling: string;
  /** Sounds that happen while it is said. */
  cues: readonly PlacedCue[];
};
/** `at` counts the characters of `shown` before the sound. */
export type PlacedCue = Cue & { at: number };

export type LineNames = {
  /** What the speaker may be called. */
  own: readonly string[];
  /** Everyone else in the story. Their lines belong to a turn of their own. */
  others: readonly string[];
  /** The sounds the voice can make. */
  noises: readonly string[];
};

const LABEL = /^[\s>*_#-]*([^:[\]\n]{1,60}?)[\s*_]*:(?:[*_]+(?=\s|$))?\s*/;
/** A name with the direction before its colon: `Mara (softly): Hush.` */
const DIRECTED = /^[\s>*_#-]*([^:[\]()\n]{1,60}?)[\s*_]*[[(]([^\])\n]{1,80})[\])][\s*_]*:[*_]*/;
const FEELING = /^[\s*_`"“]*[[(]([^\])\n]{1,80})[\])][\s*_`]*/;
/** The same, in the marks that stories use for what is done, or for words with weight. */
const MARKED = /^\s*([*_`])([^*_`\n\uE000]{1,80})\1(?=[\s"“]+\S)\s*/;
/** A new sentence after the marks. `I` can also stand in the middle of one. */
const STARTS = /^(?:["“…]|\.\.\.|\p{Lu})/u;
const STARTS_WITH_I = /^I(?![\p{L}\p{N}])/u;
/** One word with a capital is a sentence that starts with weight: `*Never* do that.` */
const STRESSED = /^\p{Lu}[^\s]*$/u;
const WHOLE = /^(?:\*[^*]+[.!?…]["”]?\*\s*)+$/;
const ACT = /(^|[^*])\*([^*]+)\*(?!\*)/g;
const TAG = /\[[^\]\n]*\]|<[^>\n]*>/g;
const QUOTES = /^["“”«]+|["“”»]+$/g;

/** Stands where a tag for a sound was, while the line around it is cleaned. */
const MARK = "\uE000";
const LEADING_MARKS = /^[\s\uE000]+/;
const TRAILING_MARKS = /[\s\uE000]+$/;

/** Joins the words around the marks again, and says where each mark was. */
function placeCues(marked: string, cues: readonly Cue[]): { text: string; cues: PlacedCue[] } {
  const placed: PlacedCue[] = [];
  let waiting: Cue[] = [];
  let text = "";
  let isApart = false;
  marked.split(MARK).forEach((piece, index) => {
    const cue = cues[index - 1];
    if (cue) waiting.push(cue);
    isApart ||= /^\s/.test(piece);
    const words = piece.trim();
    if (words) {
      if (text && isApart && !/^[.,;:!?…]/.test(words)) text += " ";
      for (const one of waiting) placed.push({ ...one, at: text.length });
      waiting = [];
      text += words;
      isApart = false;
    }
    isApart ||= /\s$/.test(piece);
  });
  for (const one of waiting) placed.push({ ...one, at: text.length });
  return { text, cues: placed };
}

/** Whether marked words at the start tell how to speak. In doubt they are said, so none are lost. */
function isDirection(marked: string, next: string): boolean {
  if (STRESSED.test(marked) || /[.!?…]["”]?$/.test(marked) || !STARTS.test(next)) return false;
  return !(STARTS_WITH_I.test(next) && /^\p{Lu}/u.test(marked));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isIn = (name: string, names: readonly string[]) => names.some((one) => same(one, name));

/** Reads a reply that was asked for as lines. While it is being written, only whole lines count. */
export function readLines(said: string, isDone: boolean, names: LineNames): SpokenLine[] {
  const raw = isDone ? withoutHalfCue(said) : said;
  const rows = raw.split("\n");
  if (!isDone) rows.pop();
  const lines: SpokenLine[] = [];
  let carried = "";
  let early: Cue[] = [];
  for (const row of rows) {
    const { text, cues } = takeCues(row, MARK);
    let rest = text.trim();
    if (!rest) continue;
    let ahead = "";
    /** A tag may stand before the name or the feeling, which are looked for at the start. */
    const passMarks = () => {
      ahead += LEADING_MARKS.exec(rest)?.[0] ?? "";
      rest = rest.replace(LEADING_MARKS, "");
    };
    passMarks();
    const directed = DIRECTED.exec(rest);
    const [, called = "", how = ""] = directed ?? [];
    const known = ["scene", "narrator", ...names.own, ...names.others];
    if (directed && isIn(called, known) && !isIn(`${called} (${how})`, known)) {
      rest = `${called}: [${how}] ${rest.slice(directed[0].length)}`;
    }
    let isNarrator = false;
    const label = LABEL.exec(rest);
    const name = label?.[1] ?? "";
    if (label && isIn(name, ["scene", "narrator"])) isNarrator = true;
    // The rest was written for someone else, who gets to answer for themselves.
    else if (label && isIn(name, names.others) && !isIn(name, names.own)) break;
    const isLabelled = label !== null && (isNarrator || isIn(name, names.own));
    if (isLabelled) rest = rest.slice(label[0].length);
    passMarks();
    let feeling = carried;
    carried = "";
    const mark = FEELING.exec(rest);
    const hasNoise = (text: string) => names.noises.some((noise) => text.includes(noise));
    if (mark?.[1] && !hasNoise(mark[0])) {
      feeling = mark[1].trim();
      rest = rest.slice(mark[0].length);
      passMarks();
    }
    // A character only talks here, so what stands between stars is something they do.
    if (!isNarrator) {
      if (isLabelled && WHOLE.test(rest)) rest = rest.replace(/\*/g, "");
      const marked = MARKED.exec(rest);
      const said = marked?.[2]?.trim() ?? "";
      const next = marked ? rest.slice(marked[0].length) : "";
      const isWhole = !isLabelled && WHOLE.test(rest);
      if (marked && !isWhole && (hasNoise(said) || !isDirection(said, next))) {
        rest = `${said} ${next}`;
      } else if (marked && !isWhole) {
        feeling ||= said;
        rest = next;
        passMarks();
      }
      rest = rest.replace(ACT, (_, before: string, act: string) => {
        return `${before} ${act.replace(/[^\uE000]/g, "")} `;
      });
    }
    const after = TRAILING_MARKS.exec(rest)?.[0] ?? "";
    rest = rest.replace(TRAILING_MARKS, "");
    const clean = (keep: readonly string[]) => {
      const words = rest
        .replace(TAG, (tag) => (keep.includes(tag) ? tag : " "))
        .replace(/[*_`#]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(QUOTES, "")
        .trim();
      return placeCues(ahead + words + after, cues);
    };
    const { text: shown, cues: placed } = clean([]);
    if (!/[\p{L}\p{N}]/u.test(shown)) {
      carried = feeling;
      early.push(...cues);
      continue;
    }
    lines.push({
      isNarrator,
      shown,
      spoken: clean(names.noises).text,
      feeling,
      cues: [...early.map((cue) => ({ ...cue, at: 0 })), ...placed],
    });
    early = [];
  }
  const last = lines.at(-1);
  if (isDone && last && early.length > 0) {
    const late = early.map((cue) => ({ ...cue, at: last.shown.length }));
    lines[lines.length - 1] = { ...last, cues: [...last.cues, ...late] };
  }
  if (isDone && lines.length === 0) {
    const text = speakable(raw);
    if (text) lines.push({ isNarrator: false, shown: text, spoken: text, feeling: "", cues: [] });
  }
  return lines;
}

/** Leaves out all sounds after the first `most` of a reply. */
export function limitCues(lines: readonly SpokenLine[], most: number): SpokenLine[] {
  let left = most;
  return lines.map((line) => {
    const cues = line.cues.slice(0, left);
    left -= cues.length;
    return { ...line, cues };
  });
}

function withTags({ shown, cues }: SpokenLine): string {
  let text = "";
  let from = 0;
  for (const cue of cues) {
    text += shown.slice(from, cue.at) + writeCue(cue);
    // Only where a space was, so the text reads the same without the tag.
    if (cue.at < shown.length && /^$|\s$/.test(shown.slice(0, cue.at))) text += " ";
    from = cue.at;
  }
  return text + shown.slice(from);
}

/** The lines as the story keeps them, so they read like any other reply. */
export const storyText = (lines: readonly SpokenLine[]): string =>
  lines.map((line) => (line.isNarrator ? withTags(line) : `"${withTags(line)}"`)).join("\n\n");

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
    const cues = line.cues.filter(({ at }) => at < start.length);
    if (start) kept.push({ ...line, shown: `${start}\u2014`, cues });
  }
  return kept.length > 0 ? kept : null;
}
