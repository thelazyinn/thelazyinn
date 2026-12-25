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
  /** None when the person wrote it, or it came from another story. */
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

export async function readFacts(
  store: Store,
  chatId: string,
  chapterId: string | null = null,
): Promise<Fact[]> {
  const rows = await store.all<FactRow>(
    `SELECT id, chapterId, messageId, sortOrder, about, fact, quote, passage, was, findJson,
            replacesJson, grade, isPinned, isEdited, isDeleted, fromChatId, createdAt
     FROM story_facts WHERE chatId = ? AND chapterId IS coalesce(?, chapterId)
     ORDER BY createdAt, sortOrder, id`,
    [chatId, chapterId],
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
  const facts = allFacts.flatMap((fact): KnownFact[] => {
    if (fact.isDeleted) return [];
    if (!fact.chapterId) return [{ ...fact, at: -1, scene: null, who: "", replacedBy: null }];
    const chapter = byId.get(fact.chapterId);
    const place = at.get(fact.messageId ?? "");
    // What the person changed or pinned doesn't need its chapter, which may be gone or cut.
    if (!chapter && !fact.isEdited && !fact.isPinned) return [];
    if (place === undefined || place < start) return [];
    const row = path[place] as PathText;
    // The message was changed or deleted, and what the fact came from is gone.
    const isGone = row.isDeleted === 1 || !oneLine(row.text).includes(fact.passage);
    if (isGone && !fact.isEdited) return [];
    return [
      {
        ...fact,
        at: place,
        scene: chapter ? sceneAt(chapter, place) : null,
        who: row.who,
        replacedBy: null,
      },
    ];
  });
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  for (const fact of facts) {
    for (const old of fact.replaces) {
      const replaced = known.get(old);
      if (replaced && replaced !== fact) replaced.replacedBy ??= fact.id;
    }
  }
  return { path, chapters, allChapters, facts, allFacts, start, end };
}
