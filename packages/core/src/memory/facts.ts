import type { Store } from "../db/store.js";
import type { CastRow } from "../engine/prompt.js";
import type { StoryTree } from "../stories/tree.js";
import {
  type Chapter,
  chaptersOn,
  readChapters,
  sourceHash,
  type UsedChapter,
} from "./chapters.js";

export type Grade = 1 | 2 | 3;

export type Fact = {
  id: string;
  /** None for the person's own rows and for what came from another story. */
  chapterId: string | null;
  messageId: string | null;
  sortOrder: number;
  about: string;
  fact: string;
  quote: string;
  /** The words of the story it comes from. */
  passage: string;
  /** How things were before, when the story changed them. */
  was: string;
  find: string[];
  replaces: string[];
  grade: Grade;
  isPinned: boolean;
  isEdited: boolean;
  isDeleted: boolean;
  fromChatId: string | null;
  /** The memory of a chapter that this row of the person's takes the place of. */
  fromFactId: string | null;
  createdAt: number;
};

/** A message on the path, deleted ones included, with its words. */
export type PathText = {
  id: string;
  isDeleted: number;
  role: string;
  who: string;
  text: string;
  /** Another one when the words changed. */
  stamp?: string;
};

/** A fact that counts on the open path. */
export type KnownFact = Fact & {
  /** Its place on the path, or -1 for one without a message. */
  at: number;
  /** Counted from the first chapter on. */
  scene: number | null;
  who: string;
  /** The fact that makes this one untrue now. */
  replacedBy: string | null;
};

export type KnownChapter = UsedChapter & {
  /** Its messages were changed since, so its line and recap may be wrong. */
  isStale: boolean;
  /** The number of its first scene. */
  firstScene: number;
};

export type KnownStory = {
  path: PathText[];
  chapters: KnownChapter[];
  allChapters: Chapter[];
  facts: KnownFact[];
  /** Every fact of the story, also those of other branches and deleted ones. */
  allFacts: Fact[];
  /** Which of the person's rows a memory of a chapter is hidden behind. */
  standsFor: ReadonlyMap<string, string>;
  start: number;
  /** The first row that no chapter covers. */
  end: number;
};

type FactRow = Omit<Fact, "find" | "replaces" | "isPinned" | "isEdited" | "isDeleted"> & {
  findJson: string;
  replacesJson: string;
  isPinned: number;
  isEdited: number;
  isDeleted: number;
};

export async function readFacts(store: Store, chatId: string): Promise<Fact[]> {
  const rows = await store.all<FactRow>(
    `SELECT id, chapterId, messageId, sortOrder, about, fact, quote, passage, was, findJson,
            replacesJson, grade, isPinned, isEdited, isDeleted, fromChatId,
            fromFactId, createdAt
     FROM story_facts WHERE chatId = ? ORDER BY createdAt, sortOrder, id`,
    [chatId],
  );
  return rows.map(({ findJson, replacesJson, isPinned, isEdited, isDeleted, ...row }) => ({
    ...row,
    find: JSON.parse(findJson) as string[],
    replaces: JSON.parse(replacesJson) as string[],
    isPinned: isPinned === 1,
    isEdited: isEdited === 1,
    isDeleted: isDeleted === 1,
  }));
}

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

const SENTENCE = /.+?(?:[.!?…。！？]+["'”’*»」』)]*|$)/gu;
/** Each sentence of a text on one line, and where it begins. */
export const sentencesOf = (text: string): { text: string; index: number }[] =>
  [...text.matchAll(SENTENCE)].map((one) => ({ text: one[0], index: one.index }));

/** Scripts that put no spaces between words, so their words can only be cut into pieces. */
const NO_SPACES =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+/gu;

/** A text without the scripts that have no spaces, and those cut into pieces of two letters. */
export function splitScripts(text: string): { rest: string; pieces: string[] } {
  const pieces = [...text.matchAll(NO_SPACES)].flatMap(([run]) => {
    const letters = [...run];
    return letters.length < 2
      ? letters
      : letters.slice(1).map((letter, index) => `${letters[index]}${letter}`);
  });
  return { rest: text.replace(NO_SPACES, " "), pieces };
}

/** Words by their first letters, so that forms of one word count as the same. Numbers stay whole. */
export function stems(text: string): Set<string> {
  const { rest, pieces } = splitScripts(text.toLowerCase());
  const words = (rest.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 3 || /[^\p{ASCII}]|\d/u.test(word))
    .map((word) => (/\d/.test(word) ? word : word.slice(0, 6)));
  return new Set([...words, ...pieces]);
}

export const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): number =>
  [...a].filter((word) => b.has(word)).length;

/** The words of a memory without what it is about, which every other one about it has too. */
function tellingWords(fact: Pick<Fact, "fact" | "about">): string[] {
  const all = [...stems(fact.fact)];
  const about = stems(fact.about);
  const telling = all.filter((word) => !about.has(word));
  return telling.length > 0 ? telling : all;
}

/**
 * The words that a memory the person decides about is known by later. `beside` are the others of
 * its message, which the decision isn't about.
 */
export function ownWords(fact: Fact, beside: readonly Fact[]): string[] {
  const others = new Set(beside.flatMap((one) => [...stems(one.fact)]));
  const all = tellingWords(fact);
  const telling = all.filter((word) => !others.has(word));
  return telling.length > 0 ? telling : all;
}

/** Whether what the person decided is about this memory, which can say it in other words. */
export function isAbout(
  own: Fact,
  fact: Pick<Fact, "id" | "messageId" | "fact" | "about" | "passage">,
): boolean {
  if (own.fromFactId === fact.id) return true;
  if (!own.messageId || own.messageId !== fact.messageId) return false;
  const known = new Set(own.find);
  const words = new Set(tellingWords(fact));
  const both = shared(known, words);
  const least = Math.min(known.size, words.size);
  if (both === 0 || both < 0.3 * least) return false;
  if (both >= 0.6 * least) return true;
  const from = new Set(sentencesOf(own.passage).map((one) => one.text.trim()));
  return sentencesOf(fact.passage).some((one) => from.has(one.text.trim()));
}

/** Whether a decision still counts: what it was about is still in the message, or it has own words. */
export function isHeld(own: Fact, text: string | undefined): boolean {
  if (own.isEdited) return true;
  if (text === undefined) return false;
  if (text.includes(own.passage)) return true;
  const words = new Set(own.find);
  return sentencesOf(own.passage).some(
    (one) => shared(words, stems(one.text)) > 0 && text.includes(one.text.trim()),
  );
}

/**
 * What was read of one story, because a long one is read several times for each reply. It is only
 * used after asking the database what changed since.
 */
export class StoryCache {
  readonly texts = new Map<string, { stamp: string; text: string }>();
  readonly hashes = new Map<string, { source: string; hash: string }>();
  chapters?: { stamp: string; rows: Chapter[] };
  facts?: { stamp: string; rows: Fact[] };
}

const stampOf = async (store: Store, table: string, chatId: string): Promise<string> => {
  const row = await store.one<{ n: number; sum: number }>(
    `SELECT count(*) AS n, total(updatedAt) AS sum FROM ${table} WHERE chatId = ?`,
    [chatId],
  );
  return `${row?.n}:${row?.sum}`;
};

async function readPath(
  store: Store,
  cache: StoryCache,
  tree: StoryTree,
  leafId: string | null,
  cast: readonly CastRow[],
): Promise<PathText[]> {
  const path = tree.pathTo(leafId);
  const names = new Map(cast.map((member) => [member.id, member.name]));
  const rows = new Map(
    (
      await store.all<{
        id: string;
        role: string;
        participantId: string | null;
        updatedAt: number;
        size: number;
      }>(
        `SELECT id, role, participantId, updatedAt, length(searchText) AS size
         FROM messages WHERE chatId = ?`,
        [tree.chatId],
      )
    ).map((row) => [row.id, { ...row, stamp: `${row.updatedAt}:${row.size}` }]),
  );
  const { texts } = cache;
  const missing = path
    .map((row) => row.id)
    .filter((id) => texts.get(id)?.stamp !== rows.get(id)?.stamp);
  for (let i = 0; i < missing.length; i += 500) {
    const ids = missing.slice(i, i + 500);
    for (const { id, updatedAt, searchText } of await store.all<{
      id: string;
      updatedAt: number;
      searchText: string;
    }>(
      `SELECT id, updatedAt, searchText FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids,
    )) {
      // The size as the database counts it, or a changed one would never match.
      const size = [...searchText].length;
      texts.set(id, { stamp: `${updatedAt}:${size}`, text: searchText });
    }
  }
  return path.map(({ id, isDeleted }) => {
    const row = rows.get(id);
    return {
      id,
      isDeleted,
      role: row?.role ?? "system",
      who: names.get(row?.participantId ?? "") ?? "Narrator",
      text: texts.get(id)?.text ?? "",
      stamp: texts.get(id)?.stamp ?? "",
    };
  });
}

export const visible = (rows: readonly PathText[]): PathText[] =>
  rows.filter((row) => !row.isDeleted);

/** Everything remembered that counts on the path to `leafId`. */
export async function knownStory(
  store: Store,
  tree: StoryTree,
  leafId: string | null,
  startId: string | null,
  cast: readonly CastRow[],
  cache = new StoryCache(),
): Promise<KnownStory> {
  const path = await readPath(store, cache, tree, leafId, cast);
  const chapterStamp = await stampOf(store, "story_chapters", tree.chatId);
  if (cache.chapters?.stamp !== chapterStamp) {
    cache.chapters = { stamp: chapterStamp, rows: await readChapters(store, tree.chatId) };
  }
  const factStamp = await stampOf(store, "story_facts", tree.chatId);
  if (cache.facts?.stamp !== factStamp) {
    cache.facts = { stamp: factStamp, rows: await readFacts(store, tree.chatId) };
  }
  const allChapters = cache.chapters.rows;
  const allFacts = cache.facts.rows;
  const { used, start, end } = chaptersOn(path, allChapters, startId);
  const at = new Map(path.map((row, index) => [row.id, index]));
  let scenes = 0;
  const chapters = await Promise.all(
    used.map(async (one): Promise<KnownChapter> => {
      const firstScene = scenes + 1;
      scenes += one.chapter.scenes.length;
      const rows = visible(path.slice(one.from, one.to + 1));
      const source = rows.map((row) => `${row.id}:${row.stamp}`).join();
      let known = cache.hashes.get(one.chapter.id);
      if (known?.source !== source) {
        known = { source, hash: await sourceHash(rows) };
        cache.hashes.set(one.chapter.id, known);
      }
      return {
        ...one,
        firstScene,
        isStale: known.hash !== one.chapter.sourceHash,
      };
    }),
  );
  const byId = new Map(chapters.map((one) => [one.chapter.id, one]));
  const sceneAt = (chapter: KnownChapter, place: number) => {
    const index = chapter.chapter.scenes.findLastIndex(
      (scene) => (at.get(scene.messageId) ?? Infinity) <= place,
    );
    return chapter.firstScene + Math.max(0, index);
  };
  const wordsAt = (place: number) => {
    const row = path[place] as PathText;
    return row.isDeleted ? undefined : oneLine(row.text);
  };
  const fromChapters = allFacts.flatMap((fact): KnownFact[] => {
    const chapter = byId.get(fact.chapterId ?? "");
    const place = at.get(fact.messageId ?? "");
    if (!chapter || place === undefined || place < start) return [];
    // The message was changed or deleted, and what the fact came from is gone.
    if (!wordsAt(place)?.includes(fact.passage)) return [];
    const { who } = path[place] as PathText;
    return [{ ...fact, at: place, scene: sceneAt(chapter, place), who, replacedBy: null }];
  });
  const byMessage = new Map<string, KnownFact[]>();
  for (const fact of fromChapters) {
    const others = byMessage.get(fact.messageId ?? "") ?? [];
    byMessage.set(fact.messageId ?? "", [...others, fact]);
  }
  const hidden = new Set<string>();
  const standsFor = new Map<string, string>();
  const own = allFacts.flatMap((fact): KnownFact[] => {
    if (fact.chapterId) return [];
    if (!fact.messageId) {
      return fact.isDeleted ? [] : [{ ...fact, at: -1, scene: null, who: "", replacedBy: null }];
    }
    const place = at.get(fact.messageId);
    if (place === undefined || place < start) return [];
    const words = wordsAt(place);
    const held = isHeld(fact, words);
    if (!held && !fact.isPinned) return [];
    const same = (byMessage.get(fact.messageId) ?? []).filter((one) => isAbout(fact, one));
    for (const one of same) hidden.add(one.id);
    if (fact.isDeleted) return [];
    const isExact = words?.includes(fact.passage) === true;
    // Its message was changed: what the chapter says now, still pinned.
    const now = isExact || fact.isEdited ? undefined : same[0];
    if (!isExact && !fact.isEdited && !now) return [];
    if (fact.fromFactId) standsFor.set(fact.fromFactId, fact.id);
    for (const one of same) standsFor.set(one.id, fact.id);
    const chapter = chapters.find((one) => one.from <= place && place <= one.to);
    return [
      {
        ...fact,
        ...(now && { about: now.about, fact: now.fact, quote: now.quote, was: now.was }),
        passage: now?.passage ?? (isExact ? fact.passage : ""),
        replaces: [...fact.replaces, ...same.flatMap((one) => one.replaces)],
        at: place,
        scene: chapter ? sceneAt(chapter, place) : null,
        who: (path[place] as PathText).who,
        replacedBy: null,
      },
    ];
  });
  const facts = [...fromChapters.filter((fact) => !hidden.has(fact.id)), ...own]
    .map((fact) => ({
      ...fact,
      replaces: [...new Set(fact.replaces.map((id) => standsFor.get(id) ?? id))],
    }))
    .sort((a, b) => a.createdAt - b.createdAt || a.sortOrder - b.sortOrder);
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  for (const fact of facts) {
    for (const old of fact.replaces) {
      const replaced = known.get(old);
      if (replaced && replaced !== fact) replaced.replacedBy ??= fact.id;
    }
  }
  return { path, chapters, allChapters, facts, allFacts, standsFor, start, end };
}
