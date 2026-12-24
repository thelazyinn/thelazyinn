import type { PromptAnchor, PromptInjection } from "@thelazyinn/sdk";
import type { Lorebook, LorebookEntry } from "../engine/library.js";
import type { Pattern } from "./patterns.js";

export type ScanSettings = { readonly scanDepth: number; readonly wholeWord: boolean };
export type Hit = {
  readonly book: Lorebook;
  readonly entry: LorebookEntry;
  readonly index: number;
  /** Plain words for the user: why this entry is in use. */
  readonly why: string;
  /** Dropped because the book's token budget ran out. */
  readonly leftOut: boolean;
};

const MAX_SCAN_CHARS = 20_000;
const MAX_RECURSION = 3;
const MAX_PATTERN = 200;
const AFTER_CHARACTER_PENALTY = 10_000;
const DEFAULT_DEPTH = 4;

const WORD = /[\p{L}\p{N}_]/u;
// Scripts written without spaces between words, where "whole word" can't be told.
const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Whether a pattern matches a text. Patterns come from strangers' lorebooks and can be made to
 * run for ever, so the scan never runs one itself.
 */
export type PatternTest = (pattern: Pattern, text: string) => boolean;

type Rules = {
  readonly secondaryKeys: readonly string[];
  readonly selective: boolean;
  readonly caseSensitive: boolean;
  readonly constant: boolean;
  readonly useRegex: boolean;
};

function rulesOf(entry: LorebookEntry): Rules {
  const r = entry.rules;
  return {
    secondaryKeys: Array.isArray(r.secondaryKeys)
      ? r.secondaryKeys.filter((key): key is string => typeof key === "string")
      : [],
    selective: r.selective === true,
    caseSensitive: r.caseSensitive === true,
    constant: r.constant === true,
    useRegex: r.useRegex === true,
  };
}

const patterns = new Map<string, Pattern | null>();

/** The pattern a key stands for, or null when it is too long or isn't one. */
export function patternOf(key: string, caseSensitive: boolean): Pattern | null {
  const slashed = /^\/([\s\S]+)\/([a-z]*)$/.exec(key);
  const source = slashed?.[1] ?? key;
  let flags = (slashed?.[2] ?? "").replace(/[^ims]/g, "");
  if (!caseSensitive && !flags.includes("i")) flags += "i";
  const id = `${flags}/${source}`;
  const known = patterns.get(id);
  if (known !== undefined) return known;
  let pattern: Pattern | null = null;
  if (source.length <= MAX_PATTERN) {
    try {
      new RegExp(source, flags);
      pattern = { source, flags };
    } catch {
      pattern = null;
    }
  }
  if (patterns.size > 500) patterns.clear();
  patterns.set(id, pattern);
  return pattern;
}

function containsWord(haystack: string, needle: string, wholeWord: boolean): boolean {
  if (!wholeWord || NO_SPACES.test(needle)) return haystack.includes(needle);
  const first = needle[0] ?? "";
  const last = needle.at(-1) ?? "";
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    const startsClean = !WORD.test(first) || at === 0 || !WORD.test(haystack[at - 1] ?? "");
    const endsClean = !WORD.test(last) || end >= haystack.length || !WORD.test(haystack[end] ?? "");
    if (startsClean && endsClean) return true;
  }
  return false;
}

function findKey(
  keys: readonly string[],
  text: string,
  rules: Rules,
  wholeWord: boolean,
  test: PatternTest,
): string | null {
  const haystack = rules.caseSensitive ? text : text.toLowerCase();
  for (const raw of keys) {
    const key = raw.trim();
    if (!key) continue;
    if (rules.useRegex) {
      const pattern = patternOf(key, rules.caseSensitive);
      if (pattern && test(pattern, text)) return key;
    } else if (containsWord(haystack, rules.caseSensitive ? key : key.toLowerCase(), wholeWord)) {
      return key;
    }
  }
  return null;
}

/** The key that made the entry match this text, or null. */
function matchEntry(
  entry: LorebookEntry,
  text: string,
  wholeWord: boolean,
  test: PatternTest,
): string | null {
  const rules = rulesOf(entry);
  const key = findKey(entry.keys, text, rules, wholeWord, test);
  if (key === null) return null;
  if (rules.selective && rules.secondaryKeys.length > 0) {
    if (findKey(rules.secondaryKeys, text, rules, wholeWord, test) === null) return null;
  }
  return key;
}

export function recentText(messages: readonly string[], userText: string, depth: number): string {
  const recent = depth > 0 ? messages.slice(-depth) : [];
  if (userText && recent.at(-1) !== userText) recent.push(userText);
  return recent.join("\n").slice(-MAX_SCAN_CHARS);
}

function scanBook(
  book: Lorebook,
  messages: readonly string[],
  userText: string,
  settings: ScanSettings,
  countTokens: (text: string) => number,
  test: PatternTest,
): Hit[] {
  const text = recentText(messages, userText, book.scanDepth ?? settings.scanDepth);
  const why = new Map<number, string>();
  const usable = book.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.isEnabled && entry.content.trim() !== "");

  for (const { entry, index } of usable) {
    if (rulesOf(entry).constant) why.set(index, "Always on");
    else {
      const key = matchEntry(entry, text, settings.wholeWord, test);
      if (key !== null) why.set(index, `Matched "${key}"`);
    }
  }

  let latest = [...why.keys()];
  for (let pass = 0; book.recursiveScanning && pass < MAX_RECURSION && latest.length > 0; pass++) {
    const found: number[] = [];
    for (const { entry, index } of usable) {
      if (why.has(index)) continue;
      for (const sourceIndex of latest) {
        const source = book.entries[sourceIndex];
        if (source && matchEntry(entry, source.content, settings.wholeWord, test) !== null) {
          why.set(index, `Mentioned in "${source.name}"`);
          found.push(index);
          break;
        }
      }
    }
    latest = found;
  }

  const ordered = usable
    .filter(({ index }) => why.has(index))
    .sort((a, b) => b.entry.priority - a.entry.priority || a.index - b.index);
  const budget = book.tokenBudget !== null && book.tokenBudget > 0 ? book.tokenBudget : null;
  let used = 0;
  let full = false;
  return ordered.map(({ entry, index }) => {
    if (budget !== null && !full) {
      used += countTokens(entry.content);
      full = used > budget;
    }
    return { book, entry, index, why: why.get(index) ?? "", leftOut: full };
  });
}

export function scanBooks(
  books: readonly Lorebook[],
  messages: readonly string[],
  userText: string,
  settings: ScanSettings,
  countTokens: (text: string) => number,
  test: PatternTest,
): Hit[] {
  return books
    .filter((book) => book.isEnabled)
    .flatMap((book) => scanBook(book, messages, userText, settings, countTokens, test));
}

function numberRule(rules: LorebookEntry["rules"], name: string): number | null {
  const value = rules[name];
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Entries change from turn to turn, so none goes in the cached start of the prompt.
 * "Before the character" entries come first, "after" ones follow with lower priority.
 */
export function placement(entry: LorebookEntry): { anchor: PromptAnchor; priority: number } {
  const position = entry.rules.position;
  const depth = numberRule(entry.rules, "depth") ?? (position === 4 ? DEFAULT_DEPTH : null);
  if (depth !== null) return { anchor: { zone: "inHistory", depth }, priority: entry.priority };
  const after = position === "after_char" || position === 1;
  return {
    anchor: { zone: "beforeHistory" },
    priority: after ? entry.priority - AFTER_CHARACTER_PENALTY : entry.priority,
  };
}

export const injectionId = (hit: Hit): string => `${hit.book.id}:${hit.index}`;

export function toInjections(hits: readonly Hit[]): PromptInjection[] {
  return hits
    .filter((hit) => !hit.leftOut)
    .map((hit) => {
      const { anchor, priority } = placement(hit.entry);
      return {
        id: injectionId(hit),
        anchor,
        role: "system" as const,
        content: hit.entry.content,
        priority,
      };
    });
}
