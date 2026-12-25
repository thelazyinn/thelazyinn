import { estimateTokens } from "../engine/prompt.js";
import { type KnownFact, type KnownStory, splitScripts } from "./facts.js";

/** Common words of a question, which would match everything. */
const COMMON = new Set(
  "the and you your that this what where when who how was were did have has had with for from not but are can could would should there then them they she her his him our out into over still just remember tell say said look back before after ever never one two last first off all any let get got make made much many which its it's ask asked says turn".split(
    " ",
  ),
);
/** Of the words looked for, so many of the rarest count. */
const MOST_WORDS = 30;
const MOST_LOOKED_FOR = 200;
const MOST_MATCHES = 60;
/** The words of a text worth searching for. */
export function searchWords(text: string): string[] {
  const { rest, pieces } = splitScripts(text.toLowerCase());
  const words = (rest.match(/\p{L}[\p{L}\p{M}]{3,}/gu) ?? []).filter((word) => !COMMON.has(word));
  return [...words, ...pieces];
}

/** What a fact is found by. */
const wordsOf = (fact: KnownFact): string =>
  `${fact.fact} ${fact.quote} ${fact.about} ${fact.find.join(" ")}`.toLowerCase();

function count(text: string, word: string): number {
  let found = 0;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) found += 1;
  return found;
}

/**
 * BM25, as SQLite's full-text search scores it over pieces of three letters. Gives the best
 * matches with 1 for the best one.
 */
export function rank(texts: readonly string[], words: readonly string[]): Map<number, number> {
  const total = texts.length;
  const lengths = texts.map((text) => Math.max(1, [...text].length - 2));
  const average = lengths.reduce((sum, one) => sum + one, 0) / Math.max(1, total);
  const scores = new Map<number, number>();
  const rarest = words
    .map((word) => {
      const counts = texts.map((text) => count(text, word));
      return { counts, having: counts.filter(Boolean).length };
    })
    .filter(({ having }) => having > 0)
    .sort((a, b) => a.having - b.having)
    .slice(0, MOST_WORDS);
  for (const { counts, having } of rarest) {
    const rarity = Math.max(1e-6, Math.log((total - having + 0.5) / (having + 0.5)));
    counts.forEach((n, i) => {
      if (n === 0) return;
      const length = 0.25 + (0.75 * (lengths[i] ?? 1)) / average;
      scores.set(i, (scores.get(i) ?? 0) + (rarity * n * 2.2) / (n + 1.2 * length));
    });
  }
  const best = [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, MOST_MATCHES);
  const top = best[0]?.[1] ?? 1;
  return new Map(best.map(([i, score]) => [i, score / top]));
}

/**
 * The room for memory in a prompt: what is always sent, and what is brought forward. `most` is
 * given when the characters and notes leave little.
 */
export function memoryRoom(
  limit: number,
  room: number,
  most = Math.floor(room / 4),
): { always: number; forward: number } {
  const wanted = Math.min(16_000, Math.max(3_000, Math.floor(limit / 10)));
  const all = Math.min(wanted, most);
  return { always: Math.floor(all * 0.75), forward: Math.floor(all / 4) };
}

const byPlace = (a: KnownFact, b: KnownFact) =>
  a.at - b.at || a.createdAt - b.createdAt || a.sortOrder - b.sortOrder;

/**
 * What is sent with every reply, in this order until it is full: pinned facts, a line for each
 * chapter, facts by grade with the newest first, then recaps from the newest chapter back. It
 * only changes with the memory itself, so services can reuse their copy of the prompt.
 */
export function alwaysSent(story: KnownStory, room: number): { text: string; isAll: boolean } {
  const facts = new Map(story.facts.map((fact) => [fact.id, fact]));
  const nowTrue = story.facts.filter((fact) => !fact.replacedBy);
  if (nowTrue.length === 0 && story.chapters.length === 0) return { text: "", isAll: true };
  const rowOf = (fact: KnownFact) => {
    const was =
      fact.replaces
        .flatMap((id) => facts.get(id)?.fact ?? [])
        .slice(0, 2)
        .join("; ") || fact.was;
    return `- ${fact.fact}${fact.quote ? ` ("${fact.quote}")` : ""}${was ? ` [before, no longer true: ${was}]` : ""}${fact.replacedBy ? " [no longer true]" : ""}`;
  };
  let left = room - 80;
  const kept = new Set<KnownFact>();
  const headings = new Set<string>();
  const keep = (list: readonly KnownFact[]) => {
    for (const fact of list) {
      const heading = headings.has(fact.about) ? 0 : estimateTokens(fact.about) + 1;
      const size = estimateTokens(rowOf(fact)) + 3 + heading;
      if (size > left) continue;
      headings.add(fact.about);
      kept.add(fact);
      left -= size;
    }
  };
  const newest = [...nowTrue].sort((a, b) => byPlace(b, a));
  // A pinned one is always sent, also when the story has moved on from it.
  keep(story.facts.filter((fact) => fact.isPinned).sort((a, b) => byPlace(b, a)));

  const told = story.chapters
    .map((one, index) => ({ ...one, number: index + 1 }))
    .filter((one) => !one.isStale);
  const lines = new Map<number, string>();
  for (const { number, chapter } of [...told].reverse()) {
    const line = `Chapter ${number}: ${chapter.line}`;
    const size = estimateTokens(line) + 1;
    if (size > left) break;
    lines.set(number, line);
    left -= size;
  }
  const others = newest.filter((fact) => !fact.isPinned);
  // What the person wrote themselves matters as much as the best the story has.
  const gradeOf = (fact: KnownFact) => (fact.isEdited ? 3 : fact.grade);
  for (const grade of [3, 2, 1]) keep(others.filter((fact) => gradeOf(fact) === grade));
  const recaps = new Map<number, string>();
  for (const { number, chapter } of [...told].reverse()) {
    const size = estimateTokens(chapter.recap) + 1;
    if (!lines.has(number) || size > left) break;
    recaps.set(number, chapter.recap);
    left -= size;
  }

  if (kept.size === 0 && lines.size === 0) return { text: "", isAll: false };
  const happened = told.flatMap(({ number }) => {
    const line = lines.get(number);
    const recap = recaps.get(number);
    return line ? [recap ? `${line}\n${recap}` : line] : [];
  });
  const about = new Map<string, string[]>();
  for (const fact of [...kept].sort(byPlace)) {
    const rows = about.get(fact.about) ?? [];
    rows.push(rowOf(fact));
    about.set(fact.about, rows);
  }
  const trueNow = [...about].map(([name, rows]) => [name, ...rows].filter(Boolean).join("\n"));
  const text = [
    "[Memory of this story, from before the messages below. It is background: keep to it, and never quote or mention it.]",
    happened.length > 0 && `What happened, oldest first:\n${happened.join("\n")}`,
    trueNow.length > 0 && `What is true now:\n${trueNow.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { text, isAll: nowTrue.every((fact) => kept.has(fact)) };
}

/** The facts that fit the moment, in the order of the story, with the words they came from. */
export function broughtForward(
  story: KnownStory,
  words: readonly string[],
  scenes: readonly number[],
  room: number,
): string {
  const { facts } = story;
  const wanted = [...new Set(words.map((word) => word.toLowerCase().trim()))]
    .filter((word) => word.length > (/^[\p{ASCII}]*$/u.test(word) ? 2 : 0))
    .slice(0, MOST_LOOKED_FOR);
  const scores = rank(facts.map(wordsOf), wanted);
  facts.forEach((fact, i) => {
    if (fact.scene !== null && scenes.includes(fact.scene)) {
      scores.set(i, (scores.get(i) ?? 0) + 0.4);
    }
  });
  // An old fact always brings those that replaced it, up to the one that is true now.
  const places = new Map(facts.map((fact, i) => [fact.id, i]));
  for (const [i, score] of [...scores]) {
    const passed = new Set([i]);
    let next = places.get(facts[i]?.replacedBy ?? "");
    while (next !== undefined && !passed.has(next)) {
      scores.set(next, Math.max(scores.get(next) ?? 0, score + 0.01 * passed.size));
      passed.add(next);
      next = places.get(facts[next]?.replacedBy ?? "");
    }
  }
  let left = room;
  const seen = new Set<string>();
  const chosen: { fact: KnownFact; text: string }[] = [];
  for (const [i] of [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    const fact = facts[i] as KnownFact;
    const passage = fact.passage && !seen.has(fact.passage) ? fact.passage : "";
    const text = `${fact.scene === null ? "" : `[Scene ${fact.scene}] `}${fact.fact}${
      passage ? `\n  > ${fact.who}: ${passage}` : ""
    }`;
    const size = estimateTokens(text) + 4;
    if (size > left) continue;
    if (passage) seen.add(passage);
    chosen.push({ fact, text });
    left -= size;
  }
  return chosen
    .sort((a, b) => byPlace(a.fact, b.fact))
    .map(({ text }) => text)
    .join("\n");
}
