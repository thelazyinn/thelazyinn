import type { SqlStatement, SqlValue } from "@thelazyinn/platform";
import {
  endOpenTools,
  HAS_OPEN_TOOLS,
  type MessagePart,
  type Store,
  searchTextOf,
} from "../db/store.js";
import type { Scene } from "../memory/chapters.js";
import { StoryError, StoryTree } from "./tree.js";

/** A column's new value in the copy: SQL that may read the old row as `r`, and a map's row as `m`. */
type Changes = Record<string, { sql: string; params?: SqlValue[] }>;

const NEW_ID = { sql: "lower(hex(randomblob(16)))" };
const value = (given: SqlValue) => ({ sql: "?", params: [given] });

/**
 * Copies rows with every column as it is, apart from `changes`. The columns are read from the
 * database, so one added later is copied too.
 */
async function copyRows(
  store: Store,
  table: string,
  changes: Changes,
  from: { sql: string; params: SqlValue[] },
): Promise<SqlStatement> {
  const columns = (
    await store.all<{ name: string }>("SELECT name FROM pragma_table_info(?)", [table])
  ).map((column) => column.name);
  const kept = columns.filter((name) => !(table === "messages" && name === "seq"));
  const values = kept.map((name) => changes[name] ?? { sql: `r.${name}`, params: [] });
  return {
    sql: `INSERT INTO ${table} (${kept.join(", ")})
          SELECT ${values.map((one) => one.sql).join(", ")} FROM ${table} r ${from.sql}`,
    params: [...values.flatMap((one) => one.params ?? []), ...from.params],
  };
}

const ofMap = (key: string) => ({ sql: `json_extract(m.value, '$.${key}')` });

/** "The harbour" becomes "The harbour (2)", then "(3)". A copy of a copy counts on. */
async function nextTitle(store: Store, title: string): Promise<string> {
  const base = title.replace(/ \(\d+\)$/, "");
  const titles = await store.all<{ title: string }>(
    "SELECT title FROM chats WHERE substr(title, 1, length(?)) = ?",
    [`${base} (`, `${base} (`],
  );
  const numbers = titles.map(({ title: other }) => {
    const end = other.slice(base.length);
    return Number(/^ \((\d+)\)$/.exec(end)?.[1] ?? 1);
  });
  return `${base} (${Math.max(1, ...numbers) + 1})`;
}

/** Work an addon is still doing belongs to the first story, so in the copy it has ended. */
async function endedTools(
  store: Store,
  newIds: ReadonlyMap<string, string>,
): Promise<SqlStatement[]> {
  const ids = JSON.stringify([...newIds.keys()]);
  const open = async (table: string, key: string) => {
    const rows = await store.all<{ id: string; partsJson: string }>(
      `SELECT ${key} AS id, partsJson FROM ${table}
       WHERE ${key} IN (SELECT value FROM json_each(?)) AND ${HAS_OPEN_TOOLS}`,
      [ids],
    );
    return rows.flatMap(({ id, partsJson }) => {
      const parts = endOpenTools(
        JSON.parse(partsJson) as MessagePart[],
        "The story was copied before this was done",
      );
      return parts ? [{ to: newIds.get(id) ?? "", parts }] : [];
    });
  };
  return [
    ...(await open("messages", "id")).map(({ to, parts }) => ({
      sql: "UPDATE messages SET partsJson = ?, searchText = ? WHERE id = ?",
      params: [JSON.stringify(parts), searchTextOf(parts), to],
    })),
    ...(await open("message_originals", "messageId")).map(({ to, parts }) => ({
      sql: "UPDATE message_originals SET partsJson = ? WHERE messageId = ?",
      params: [JSON.stringify(parts), to],
    })),
  ];
}

/**
 * The chapters that end before the copy does, and their facts, with the ids of the copy. Chapters
 * can begin or end on a deleted message, which isn't copied, so they move to the nearest one.
 */
async function copyMemory(
  store: Store,
  chatId: string,
  id: string,
  fullPath: readonly { id: string; isDeleted: number }[],
  newIds: ReadonlyMap<string, string>,
): Promise<SqlStatement[]> {
  const at = new Map(fullPath.map((row, index) => [row.id, index]));
  const copied = (from: number | undefined, step: 1 | -1) => {
    if (from === undefined) return undefined;
    for (let i = from; fullPath[i]; i += step) {
      const to = newIds.get(fullPath[i]?.id ?? "");
      if (to) return to;
    }
    return undefined;
  };
  const order = [...newIds.values()];
  const chapters = await store.all<{
    id: string;
    firstMessageId: string;
    lastMessageId: string;
    scenesJson: string;
  }>(
    "SELECT id, firstMessageId, lastMessageId, scenesJson FROM story_chapters WHERE chatId = ? ORDER BY id",
    [chatId],
  );
  // Of two over the same messages the lower id counts, so the copies keep their order.
  const chapterIds = chapters.map(() => store.id()).sort();
  const kept = chapters.flatMap((row, index) => {
    const first = copied(at.get(row.firstMessageId), 1);
    const last = copied(at.get(row.lastMessageId), -1);
    // Nothing of it is left when all its messages were deleted.
    if (order.indexOf(first ?? "") > order.indexOf(last ?? "")) return [];
    if (!first || !last) return [];
    const scenes = (JSON.parse(row.scenesJson) as Scene[]).map((scene) => ({
      ...scene,
      messageId: copied(at.get(scene.messageId), 1) ?? last,
    }));
    return [{ from: row.id, to: chapterIds[index] as string, first, last, scenes }];
  });
  const toChapter = new Map(kept.map((one) => [one.from, one.to]));
  const facts = (
    await store.all<{
      id: string;
      chapterId: string | null;
      messageId: string | null;
      replacesJson: string;
      isEdited: number;
      fromFactId: string | null;
    }>(
      "SELECT id, chapterId, messageId, replacesJson, isEdited, fromFactId FROM story_facts WHERE chatId = ?",
      [chatId],
    )
  ).filter(
    (row) =>
      ((!row.chapterId || toChapter.has(row.chapterId)) &&
        (!row.messageId || newIds.has(row.messageId))) ||
      // What the person changed outlives its message, and comes along as one of their own.
      (row.isEdited === 1 && at.has(row.messageId ?? "")),
  );
  const toFact = new Map(facts.map((row) => [row.id, store.id()]));
  const factMap = facts.map((row) => ({
    from: row.id,
    to: toFact.get(row.id),
    chapter: toChapter.get(row.chapterId ?? "") ?? null,
    fact: toFact.get(row.fromFactId ?? "") ?? null,
    message: newIds.get(row.messageId ?? "") ?? null,
    replaces: JSON.stringify(
      (JSON.parse(row.replacesJson) as string[]).flatMap((old) => toFact.get(old) ?? []),
    ),
  }));
  const from = (map: unknown) => ({
    sql: "JOIN json_each(?) m ON json_extract(m.value, '$.from') = r.id",
    params: [JSON.stringify(map)],
  });
  return [
    await copyRows(
      store,
      "story_chapters",
      {
        id: ofMap("to"),
        chatId: value(id),
        firstMessageId: ofMap("first"),
        lastMessageId: ofMap("last"),
        scenesJson: ofMap("scenes"),
      },
      from(kept),
    ),
    await copyRows(
      store,
      "story_facts",
      {
        id: ofMap("to"),
        chatId: value(id),
        chapterId: ofMap("chapter"),
        messageId: ofMap("message"),
        fromFactId: ofMap("fact"),
        replacesJson: ofMap("replaces"),
      },
      from(factMap),
    ),
  ];
}

/**
 * Makes a new story of the messages from the start down to `messageId`, with the same cast, notes,
 * choices, pictures and addon state. Other versions of a message stay in the first story.
 */
export async function forkChat(store: Store, chatId: string, messageId: string): Promise<string> {
  const tree = await StoryTree.load(store, chatId);
  if (tree.get(messageId).isDeleted) {
    throw new StoryError("NOT_FOUND", "The message doesn't exist");
  }
  const chat = await store.one<{ title: string }>("SELECT title FROM chats WHERE id = ?", [chatId]);
  const id = store.id();
  const now = store.now();
  const path = tree.pathTo(messageId).filter((row) => !row.isDeleted);
  const newIds = new Map(path.map((row) => [row.id, store.id()]));
  const idOf = (old: string | null | undefined) => (old && newIds.get(old)) || null;
  // The start is noted on the story's last message only, so an earlier one doesn't know of it.
  const openStart = tree.pathTo(tree.currentLeafId).some((row) => row.id === messageId)
    ? tree.contextStart(tree.currentLeafId)
    : null;
  const startOf = (row: { id: string }) =>
    (row.id === messageId && idOf(openStart)) || idOf(tree.contextStart(row.id));
  const messages = JSON.stringify(
    path.map((row, index) => ({
      from: row.id,
      to: idOf(row.id),
      parent: idOf(path[index - 1]?.id),
      child: idOf(path[index + 1]?.id),
      start: startOf(row),
    })),
  );
  const people = await store.all<{ id: string }>(
    "SELECT id FROM chat_participants WHERE chatId = ? ORDER BY id",
    [chatId],
  );
  // Colors are given out in the order of the ids, so the copies keep that order.
  const castIds = people.map(() => store.id()).sort();
  const cast = JSON.stringify(Object.fromEntries(people.map((one, i) => [one.id, castIds[i]])));
  const member = (column: string) => ({
    sql: `(SELECT c.value FROM json_each(?) c WHERE c.key = r.${column})`,
    params: [cast],
  });
  const here = value(id);
  const inStory = { sql: "WHERE r.chatId = ?", params: [chatId] };
  const ofMessages = (column: string, order = "") => ({
    sql: `JOIN json_each(?) m ON json_extract(m.value, '$.from') = r.${column} ${order}`,
    params: [messages],
  });

  await store.batch([
    await copyRows(
      store,
      "chats",
      {
        id: here,
        title: value(await nextTitle(store, chat?.title ?? "")),
        // Naming it by itself would take away the number. One that only has its opening gets a name.
        ...(path.some((row) => row.id !== path[0]?.id) && { titleSource: value("user") }),
        pinnedAt: value(null),
        archivedAt: value(null),
        currentLeafId: value(idOf(messageId)),
        lastRootId: value(idOf(path[0]?.id)),
        activeParticipantId: member("activeParticipantId"),
        lastActivityAt: value(now),
        createdAt: value(now),
        updatedAt: value(now),
      },
      { sql: "WHERE r.id = ?", params: [chatId] },
    ),
    await copyRows(store, "chat_participants", { id: member("id"), chatId: here }, inStory),
    await copyRows(
      store,
      "messages",
      {
        id: ofMap("to"),
        chatId: here,
        parentMessageId: ofMap("parent"),
        lastChildId: ofMap("child"),
        contextStartId: ofMap("start"),
        participantId: member("participantId"),
      },
      ofMessages("id", "ORDER BY m.key"),
    ),
    await copyRows(store, "message_files", { messageId: ofMap("to") }, ofMessages("messageId")),
    await copyRows(
      store,
      "message_originals",
      { messageId: ofMap("to"), chatId: here, sentPromptJson: value(null) },
      ofMessages("messageId"),
    ),
    await copyRows(
      store,
      "node_state",
      { id: NEW_ID, chatId: here, messageId: ofMap("to") },
      ofMessages("messageId"),
    ),
    await copyRows(
      store,
      "node_state",
      { id: NEW_ID, chatId: here },
      { sql: "WHERE r.chatId = ? AND r.messageId IS NULL", params: [chatId] },
    ),
    await copyRows(
      store,
      "pictures",
      { id: NEW_ID, chatId: here, messageId: ofMap("to") },
      ofMessages("messageId"),
    ),
    await copyRows(store, "chat_notes", { id: NEW_ID, chatId: here }, inStory),
    ...(await copyMemory(store, chatId, id, tree.pathTo(messageId), newIds)),
    await copyRows(store, "chat_addons", { chatId: here }, inStory),
    await copyRows(store, "lorebook_links", { id: NEW_ID, chatId: here }, inStory),
    await copyRows(
      store,
      "voices",
      { ownerId: here },
      { sql: "WHERE r.ownerKind = 'story' AND r.ownerId = ?", params: [chatId] },
    ),
    await copyRows(
      store,
      "device_settings",
      { key: value(`words:${id}`) },
      { sql: "WHERE r.key = ?", params: [`words:${chatId}`] },
    ),
    ...(await endedTools(store, newIds)),
  ]);
  return id;
}
