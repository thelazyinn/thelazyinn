import type { Store } from "../db/store.js";
import type { ChatRow } from "../engine/prompt.js";
import { splitGeneration } from "../engine/settings.js";
import { sha256Hex } from "../library/characters.js";
import { type StoryTree, setContextStart } from "../stories/tree.js";

/** A stretch of a chapter, and one line on what happens in it. */
export type Scene = { messageId: string; line: string };

export type Chapter = {
  id: string;
  firstMessageId: string;
  lastMessageId: string;
  line: string;
  recap: string;
  scenes: Scene[];
  sourceHash: string;
};

type PathRow = { id: string; isDeleted: number };

/** A chapter that counts on this path, and the rows it covers, both ends included. */
export type UsedChapter = { chapter: Chapter; from: number; to: number };

/** So many of the newest messages are always sent word for word, if they fit. */
export const KEPT_MESSAGES = 20;

/** Follows the chapters from a row on. Of two that begin at the same place, the lower id counts. */
function follow(
  path: readonly PathRow[],
  chapters: readonly UsedChapter[],
  start: number,
): UsedChapter[] {
  const used: UsedChapter[] = [];
  let at = start;
  for (;;) {
    // A deleted message between two chapters belongs to neither.
    const next = chapters.find(
      ({ from }) => from >= at && path.slice(at, from).every((row) => row.isDeleted),
    );
    if (!next) return used;
    used.push(next);
    at = next.to + 1;
  }
}

/**
 * The chapters that count on a path. They join up from the first message, or from the start that
 * the person set, when that lies inside one: its messages are sent again until they have a
 * chapter of their own. `end` is the first row that no chapter covers.
 */
export function chaptersOn(
  path: readonly PathRow[],
  chapters: readonly Chapter[],
  startId: string | null,
): { used: UsedChapter[]; start: number; end: number } {
  const at = new Map(path.map((row, index) => [row.id, index]));
  const here = chapters
    .flatMap((chapter) => {
      const from = at.get(chapter.firstMessageId);
      const to = at.get(chapter.lastMessageId);
      return from !== undefined && to !== undefined && from <= to ? [{ chapter, from, to }] : [];
    })
    .sort((a, b) => (a.chapter.id < b.chapter.id ? -1 : 1));
  const start = (startId && at.get(startId)) || 0;
  const endOf = (list: UsedChapter[]) => (list.at(-1)?.to ?? -1) + 1;
  let used = follow(path, here, 0);
  const isCut = used.some(({ from, to }) => from < start && to >= start);
  if (start > 0 && (isCut || endOf(used) <= start)) used = follow(path, here, start);
  return {
    used: used.filter(({ to }) => to >= start),
    start,
    end: Math.max(start, endOf(used)),
  };
}

export async function readChapters(store: Store, chatId: string): Promise<Chapter[]> {
  const rows = await store.all<Omit<Chapter, "scenes"> & { scenesJson: string }>(
    `SELECT id, firstMessageId, lastMessageId, line, recap, scenesJson, sourceHash
     FROM story_chapters WHERE chatId = ?`,
    [chatId],
  );
  return rows.map(({ scenesJson, ...row }) => ({
    ...row,
    scenes: JSON.parse(scenesJson) as Scene[],
  }));
}

/** Whether the app remembers this story: its own choice, else the setting. */
export async function isRemembered(
  store: Store,
  chat: Pick<ChatRow, "generationJson">,
): Promise<boolean> {
  const { own } = splitGeneration(chat.generationJson);
  if (own.rememberStories !== undefined) return own.rememberStories;
  const row = await store.one<{ valueJson: string }>(
    "SELECT valueJson FROM settings WHERE key = 'rememberStories'",
  );
  return row ? JSON.parse(row.valueJson) === true : true;
}

/**
 * Where the AI starts reading by the person's choice. When the app may move the start by itself,
 * it isn't known who set it, and memory takes the place of moving it.
 */
export const chosenStart = (
  tree: StoryTree,
  leafId: string | null,
  chat: Pick<ChatRow, "autoMoveStart">,
): string | null => (chat.autoMoveStart === 1 ? null : tree.contextStart(leafId));

/**
 * Moves the start for the person or an addon. The app then stops moving it by itself while memory
 * is on, or it couldn't tell their start from one of its own.
 */
export async function chooseStart(
  store: Store,
  chatId: string,
  messageId: string | null,
): Promise<void> {
  const chat = await store.one<Pick<ChatRow, "generationJson">>(
    "SELECT generationJson FROM chats WHERE id = ?",
    [chatId],
  );
  const isOn = messageId !== null && chat !== undefined && (await isRemembered(store, chat));
  await setContextStart(
    store,
    chatId,
    messageId,
    isOn
      ? [
          {
            sql: "UPDATE chats SET autoMoveStart = 0, updatedAt = ? WHERE id = ? AND autoMoveStart = 1",
            params: [store.now(), chatId],
          },
        ]
      : [],
  );
}

/** The rows of a path that are sent word for word, and how many of them chapters cover too. */
export function wordForWord<T extends PathRow>(
  path: readonly T[],
  chapters: readonly Chapter[],
  startId: string | null,
): { rows: T[]; covered: number } {
  const { start, end } = chaptersOn(path, chapters, startId);
  const visible = path.slice(start).filter((row) => !row.isDeleted);
  const newer = path.slice(end).filter((row) => !row.isDeleted);
  const rows = newer.length >= KEPT_MESSAGES ? newer : visible.slice(-KEPT_MESSAGES);
  return { rows, covered: Math.max(0, rows.length - newer.length) };
}

/**
 * Over the words and who said them, never over ids, because a copied story has new ones. A change
 * here makes every chapter of every story be written again.
 */
export function sourceHash(rows: readonly { role: string; text: string }[]): Promise<string> {
  const source = rows.map(({ role, text }) => [role, text]);
  return sha256Hex(new TextEncoder().encode(JSON.stringify(source)));
}
