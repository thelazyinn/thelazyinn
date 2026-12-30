import type { SqlStatement } from "@thelazyinn/platform";
import type { By } from "@thelazyinn/sdk";
import { fillNames } from "../cards/card.js";
import type { Store } from "../db/store.js";
import { chooseStart, isRemembered } from "../memory/chapters.js";
import type { Memory } from "../memory/memory.js";
import { createChat, deleteChat } from "../stories/chats.js";
import { exportStory, type StoryExportFormat } from "../stories/export.js";
import { forkChat } from "../stories/fork.js";
import {
  addMessage,
  deleteMessage,
  editMessage,
  readBranch,
  restoreOriginal,
  type StoredMessage,
  StoryTree,
  selectMessage,
} from "../stories/tree.js";
import type { Generation, ModelRef } from "./ai.js";
import { EngineError } from "./errors.js";
import type { Events } from "./events.js";
import type { Library, SharedFile } from "./library.js";
import { type CastRow, castRef, readCast, readChat } from "./prompt.js";
import { readSettings, type StoryOwn, splitGeneration } from "./settings.js";
import type { StorySetup } from "./setup.js";
import type { AddonPort, Turns } from "./turns.js";

export type ChatSummary = {
  id: string;
  title: string;
  folderId: string | null;
  isPinned: boolean;
  isArchived: boolean;
  lastActivityAt: number;
  preview: string;
  avatars: { name: string; hash: string | null }[];
  isReplying: boolean;
};

/** What tells the people of a group apart. The app decides how each one looks in a theme. */
export const CAST_COLORS = [
  "teal",
  "rose",
  "violet",
  "amber",
  "sky",
  "sage",
  "orchid",
  "coral",
] as const;
export type CastColor = (typeof CAST_COLORS)[number];

export type CastMember = {
  id: string;
  kind: "human" | "ai";
  name: string;
  characterId: string | null;
  personaId: string | null;
  avatarHash: string | null;
  isMuted: boolean;
  hasLeft: boolean;
  /** Was made from a character that is no longer in the library. */
  isMissing: boolean;
  model: ModelRef | null;
  generation: Generation;
  /** Null leaves the choice to the app. */
  color: CastColor | "none" | null;
};

/** A newer app can sync a color this one doesn't know. */
const colorOf = (saved: string | null): CastMember["color"] =>
  saved === "none" ? saved : (CAST_COLORS.find((color) => color === saved) ?? null);

const member = (row: CastRow): CastMember => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  characterId: row.characterId,
  personaId: row.personaId,
  avatarHash: row.avatarHash,
  isMuted: row.isMuted === 1,
  hasLeft: row.leftAt !== null,
  isMissing: row.kind === "ai" && row.characterId === null && row.leftAt === null,
  model: castRef(row),
  generation: JSON.parse(row.generationJson) as Generation,
  color: colorOf(row.color),
});

export type Note = { id: string; text: string; isEnabled: boolean };
export type Draft = { text: string; files: { hash: string; mimeType: string }[] };

/** Stories: the list, one story, its people, notes and draft. */
export class Chats {
  addons: AddonPort | undefined;
  setup: Pick<StorySetup, "begin" | "stateOf"> | undefined;
  memory: Pick<Memory, "forget"> | undefined;

  constructor(
    private readonly store: Store,
    private readonly events: Events,
    private readonly turns: Turns,
    private readonly library: Library,
  ) {}

  private emitCastChanged(chatId: string, by: By = { kind: "user" }): void {
    this.addons?.emitFeed("cast.changed", { chatId }, by);
  }

  async list(
    input: { folderId?: string | null; archived?: boolean; offset?: number; limit?: number } = {},
  ): Promise<{ chats: ChatSummary[]; hasMore: boolean }> {
    const limit = input.limit ?? 50;
    const params: (string | number)[] = [];
    let where = input.archived ? "c.archivedAt IS NOT NULL" : "c.archivedAt IS NULL";
    if (input.folderId) {
      where += " AND c.folderId = ?";
      params.push(input.folderId);
    } else if (input.folderId === null) where += " AND c.folderId IS NULL";
    const rows = await this.store.all<{
      id: string;
      title: string;
      folderId: string | null;
      pinnedAt: number | null;
      archivedAt: number | null;
      lastActivityAt: number;
      preview: string | null;
      avatarsJson: string;
    }>(
      `SELECT c.id, c.title, c.folderId, c.pinnedAt, c.archivedAt, c.lastActivityAt,
              (SELECT substr(searchText, 1, 160) FROM messages m WHERE m.id = c.currentLeafId) AS preview,
              (SELECT json_group_array(json_object('name', name, 'hash', avatarHash)) FROM
                (SELECT name, avatarHash FROM chat_participants p
                 WHERE p.chatId = c.id AND p.kind = 'ai' AND p.leftAt IS NULL ORDER BY turnOrder LIMIT 3)) AS avatarsJson
       FROM chats c WHERE ${where}
       ORDER BY c.pinnedAt IS NULL, c.pinnedAt DESC, c.lastActivityAt DESC LIMIT ? OFFSET ?`,
      [...params, limit + 1, input.offset ?? 0],
    );
    return {
      hasMore: rows.length > limit,
      chats: rows.slice(0, limit).map((row) => ({
        id: row.id,
        title: row.title,
        folderId: row.folderId,
        isPinned: row.pinnedAt !== null,
        isArchived: row.archivedAt !== null,
        lastActivityAt: row.lastActivityAt,
        preview: row.preview ?? "",
        avatars: JSON.parse(row.avatarsJson) as ChatSummary["avatars"],
        isReplying: this.turns.activeIn(row.id) !== null,
      })),
    };
  }

  private async human(personaId: string | null | undefined) {
    const settings = await readSettings(this.store);
    const id = personaId === undefined ? settings.defaultPersonaId : personaId;
    const persona = id
      ? await this.store.one<{ id: string; name: string; avatarHash: string | null }>(
          "SELECT id, name, avatarHash FROM personas WHERE id = ?",
          [id],
        )
      : undefined;
    return {
      name: persona?.name ?? "You",
      personaId: persona?.id ?? null,
      avatarHash: persona?.avatarHash ?? null,
    };
  }

  async create(input: {
    characterIds: string[];
    personaId?: string | null;
    /** Which greeting starts the story. `null` starts with an empty page. */
    greeting?: number | null;
    folderId?: string | null;
  }): Promise<{ id: string }> {
    const characters = await Promise.all(
      input.characterIds.map((id) => this.library.character(id)),
    );
    const first = characters[0];
    if (!first) throw new EngineError("INVALID", "A story needs at least one character");
    const human = await this.human(input.personaId);
    const id = await createChat(this.store, {
      title: characters.map((character) => character.name).join(", "),
      folderId: input.folderId,
      participants: [
        { kind: "human", role: "player", ...human },
        ...characters.map((character) => ({
          kind: "ai" as const,
          role: "npc" as const,
          name: character.name,
          characterId: character.id,
          avatarHash: character.avatarHash,
        })),
      ],
      greetings: (input.greeting === null ? [] : first.greetings).map((text) =>
        fillNames(text, { char: first.nickname || first.name, user: human.name }),
      ),
    });
    if (input.greeting) {
      const roots = await this.store.all<{ id: string }>(
        "SELECT id FROM messages WHERE chatId = ? AND parentMessageId IS NULL ORDER BY createdAt, id",
        [id],
      );
      const chosen = roots[input.greeting];
      if (chosen) await selectMessage(this.store, id, chosen.id);
    }
    await this.setup?.begin(id);
    this.events.changed("chats", id);
    return { id };
  }

  /** Adds a new root opening message (as a swipeable sibling when a greeting already exists). */
  async addOpening(input: {
    chatId: string;
    text: string;
    speakerId?: string | null;
  }): Promise<{ id: string }> {
    const raw = input.text.trim();
    if (!raw) throw new EngineError("INVALID", "Write an opening first");
    return this.turns.hold(input.chatId, async () => {
      const branch = await readBranch(this.store, input.chatId, { limit: 2 });
      if (
        branch.hasOlder ||
        branch.messages.length > 1 ||
        (branch.messages.length === 1 && branch.messages[0]?.role !== "assistant")
      ) {
        throw new EngineError("INVALID", "A new opening can only be added before the story begins");
      }
      const cast = await readCast(this.store, input.chatId);
      const present = cast.filter((m) => m.leftAt === null);
      const speaker =
        (input.speakerId
          ? present.find((m) => m.id === input.speakerId && m.kind === "ai")
          : null) ?? present.find((m) => m.kind === "ai");
      const human = present.find((m) => m.kind === "human");
      const cardRow = speaker?.characterId
        ? await this.store.one<{ nickname: string | null }>(
            "SELECT nickname FROM characters WHERE id = ?",
            [speaker.characterId],
          )
        : undefined;
      const text = fillNames(raw, {
        char: cardRow?.nickname?.trim() || speaker?.name || "Narrator",
        user: human?.name ?? "You",
      });
      const id = await addMessage(
        this.store,
        input.chatId,
        {
          role: "assistant",
          participantId: speaker?.id ?? null,
          parts: [{ type: "text", text }],
          status: "complete",
        },
        { parentId: null },
      );
      this.events.changed("messages", input.chatId);
      return { id };
    });
  }

  async open(chatId: string) {
    const chat = await readChat(this.store, chatId);
    const cast = await readCast(this.store, chatId);
    const page = await this.page({ chatId });
    return {
      id: chat.id,
      title: chat.title,
      folderId: chat.folderId,
      isPinned: chat.pinnedAt !== null,
      isArchived: chat.archivedAt !== null,
      activeParticipantId: chat.activeParticipantId,
      presetId: chat.presetId,
      presetValues: JSON.parse(chat.presetValuesJson) as Record<string, never>,
      model: castRef(chat),
      ...splitGeneration(chat.generationJson),
      memoryLimit: chat.memoryLimit,
      autoMoveStart: chat.autoMoveStart === 1,
      aiPictures: chat.aiPictures === 1,
      takeoverAddonId: chat.takeoverAddonId,
      cast: cast.map(member),
      notes: await this.notes(chatId),
      draft: await this.draft(chatId),
      turn: this.turns.activeIn(chatId),
      setup: this.setup?.stateOf(chatId) ?? null,
      ...page,
    };
  }

  async page(input: { chatId: string; before?: string; limit?: number }): Promise<{
    messages: StoredMessage[];
    hasOlder: boolean;
    contextStartId: string | null;
  }> {
    const page = await readBranch(this.store, input.chatId, input);
    if (page.contextStartId === null) return page;
    const chat = await readChat(this.store, input.chatId);
    // The app moved this start itself, and memory takes the place of that.
    const isIgnored = chat.autoMoveStart === 1 && (await isRemembered(this.store, chat));
    return isIgnored ? { ...page, contextStartId: null } : page;
  }

  async update(
    input: {
      id: string;
      title?: string;
      isPinned?: boolean;
      isArchived?: boolean;
      folderId?: string | null;
      presetId?: string | null;
      presetValues?: Record<string, unknown>;
      model?: ModelRef | null;
      generation?: Generation;
      /** Replaces all of the story's own choices. */
      own?: StoryOwn;
      memoryLimit?: number | null;
      autoMoveStart?: boolean;
      aiPictures?: boolean;
      takeoverAddonId?: string | null;
    },
    by: By = { kind: "user" },
  ): Promise<void> {
    const now = this.store.now();
    const sets: Record<string, string | number | null> = {};
    if (input.title !== undefined) {
      const title = input.title.trim();
      if (!title) throw new EngineError("INVALID", "A story needs a name");
      sets.title = title;
      sets.titleSource = "user";
    }
    if (input.isPinned !== undefined) sets.pinnedAt = input.isPinned ? now : null;
    if (input.isArchived !== undefined) sets.archivedAt = input.isArchived ? now : null;
    if (input.folderId !== undefined) sets.folderId = input.folderId;
    if (input.presetId !== undefined) {
      sets.presetId = input.presetId;
      sets.presetValuesJson = "{}";
    }
    if (input.presetValues) sets.presetValuesJson = JSON.stringify(input.presetValues);
    if (input.model !== undefined) {
      sets.connectionId = input.model?.connectionId ?? null;
      sets.modelId = input.model?.modelId ?? null;
    }
    if (input.generation || input.own) {
      const now = splitGeneration((await readChat(this.store, input.id)).generationJson);
      const { generation } = input.generation
        ? splitGeneration(JSON.stringify(input.generation))
        : now;
      const story = input.own ?? now.own;
      sets.generationJson = JSON.stringify({
        ...generation,
        ...(Object.keys(story).length > 0 && { story }),
      });
    }
    if (input.memoryLimit !== undefined) sets.memoryLimit = input.memoryLimit;
    if (input.autoMoveStart !== undefined) sets.autoMoveStart = input.autoMoveStart ? 1 : 0;
    if (input.aiPictures !== undefined) sets.aiPictures = input.aiPictures ? 1 : 0;
    if (input.takeoverAddonId !== undefined) sets.takeoverAddonId = input.takeoverAddonId;
    await this.store.batch([updateStatement("chats", input.id, sets, now)]);
    if (input.own?.rememberStories === false) await this.memory?.forget(input.id);
    this.events.changed("chats", input.id);
    if (input.takeoverAddonId !== undefined) this.events.changed("addons", input.id);
    this.addons?.emitFeed("options.changed", { chatId: input.id }, by);
  }

  /** A new story with everything up to a message. Refused while a reply is arriving. */
  async fork(input: { chatId: string; messageId: string }): Promise<{ id: string }> {
    const id = await this.turns.hold(input.chatId, () =>
      forkChat(this.store, input.chatId, input.messageId),
    );
    this.addons?.storyCopied(input.chatId, id);
    this.events.changed("chats", id);
    return { id };
  }

  async delete(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.turns.stop(id);
      await this.memory?.forget(id);
      await deleteChat(this.store, id);
    }
    this.events.changed("chats", ...ids);
  }

  /** Titles and messages that contain the words. Three letters or more use the search index. */
  async search(
    query: string,
  ): Promise<
    { chatId: string; title: string; messageId: string | null; text: string; createdAt: number }[]
  > {
    const words = query.trim();
    if (!words) return [];
    const like = `%${words.replace(/[\\%_]/g, "\\$&")}%`;
    const titles = await this.store.all<{ chatId: string; title: string; createdAt: number }>(
      `SELECT id AS chatId, title, lastActivityAt AS createdAt FROM chats WHERE title LIKE ? ESCAPE '\\'
       ORDER BY lastActivityAt DESC LIMIT 20`,
      [like],
    );
    const isIndexed = [...words].length >= 3;
    const messages = await this.store.all<{
      chatId: string;
      title: string;
      messageId: string;
      text: string;
      createdAt: number;
    }>(
      `SELECT m.chatId, c.title, m.id AS messageId, m.createdAt,
              substr(m.searchText, max(1, instr(lower(m.searchText), lower(?)) - 60), 200) AS text
       FROM messages m JOIN chats c ON c.id = m.chatId
       WHERE m.isDeleted = 0 AND ${
         isIndexed
           ? "m.seq IN (SELECT rowid FROM message_search WHERE message_search MATCH ?)"
           : "m.searchText LIKE ? ESCAPE '\\'"
       } ORDER BY m.createdAt DESC LIMIT 100`,
      [words, isIndexed ? `"${words.replace(/"/g, '""')}"` : like],
    );
    return [...titles.map((row) => ({ ...row, messageId: null, text: "" })), ...messages];
  }

  async export(input: { id: string; format: StoryExportFormat }): Promise<SharedFile> {
    const out = await exportStory(this.store, input.id, input.format);
    return { name: out.name, content: new Blob([out.text], { type: out.mimeType }) };
  }

  // Folders

  folders() {
    return this.store.all<{ id: string; name: string }>(
      "SELECT id, name FROM folders ORDER BY sortOrder, createdAt",
    );
  }

  async saveFolder(input: { id?: string; name: string }) {
    const name = input.name.trim();
    if (!name) throw new EngineError("INVALID", "A folder needs a name");
    const id = input.id ?? this.store.id();
    const now = this.store.now();
    await this.store.batch([
      {
        sql: `INSERT INTO folders (id, name, sortOrder, createdAt, updatedAt) VALUES (?, ?, (SELECT count(*) FROM folders), ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, updatedAt = excluded.updatedAt`,
        params: [id, name, now, now],
      },
    ]);
    this.events.changed("folders", id);
    return { id };
  }

  async reorderFolders(ids: string[]): Promise<void> {
    await this.store.batch(
      ids.map((id, index) => ({
        sql: "UPDATE folders SET sortOrder = ? WHERE id = ?",
        params: [index, id],
      })),
    );
    this.events.changed("folders");
  }

  async deleteFolder(input: { id: string; stories: "delete" | "keep" }): Promise<void> {
    if (input.stories === "delete") {
      const rows = await this.store.all<{ id: string }>("SELECT id FROM chats WHERE folderId = ?", [
        input.id,
      ]);
      await this.delete(rows.map((row) => row.id));
    }
    await this.store.batch([
      // The other devices empty the folder themselves when they learn it was deleted.
      ...this.store.unrecorded([
        { sql: "UPDATE chats SET folderId = NULL WHERE folderId = ?", params: [input.id] },
      ]),
      { sql: "DELETE FROM folders WHERE id = ?", params: [input.id] },
    ]);
    this.events.changed("folders", input.id);
    this.events.changed("chats");
  }

  // Messages

  private idle(chatId: string): void {
    const turn = this.turns.activeIn(chatId);
    if (turn && turn.stage !== "addons") {
      throw new EngineError("BUSY", "Stop the reply first");
    }
    this.turns.letGo(chatId);
  }

  /** Changes the words and keeps the message's pictures and everything else. */
  async editMessage(
    input: { chatId: string; messageId: string; text: string },
    by: By = { kind: "user" },
  ): Promise<void> {
    this.idle(input.chatId);
    const row = await this.store.one<{ partsJson: string }>(
      "SELECT partsJson FROM messages WHERE id = ? AND chatId = ?",
      [input.messageId, input.chatId],
    );
    if (!row) throw new EngineError("NOT_FOUND", "The message doesn't exist");
    const parts = JSON.parse(row.partsJson) as StoredMessage["parts"];
    let isPlaced = false;
    const next = parts.flatMap((part): StoredMessage["parts"] => {
      if (part.type !== "text") return [part];
      if (isPlaced) return [];
      isPlaced = true;
      return [{ type: "text", text: input.text }];
    });
    if (!isPlaced) next.unshift({ type: "text", text: input.text });
    await editMessage(this.store, input.messageId, next, {
      chatId: input.chatId,
      keepOriginal: by.kind === "addon",
    });
    this.events.changed("messages", input.chatId);
    this.addons?.emitFeed(
      "message.changed",
      { chatId: input.chatId, messageId: input.messageId },
      by,
    );
  }

  /**
   * With `canUndo`, `restoreMessage` can put it back until this is called once more without it,
   * which deletes it for good.
   */
  async deleteMessage(
    input: { chatId: string; messageId: string; canUndo?: boolean },
    by: By = { kind: "user" },
  ): Promise<void> {
    this.idle(input.chatId);
    const keepOriginal = by.kind === "addon" || input.canUndo === true;
    const before = await this.store.one<{ isDeleted: number }>(
      "SELECT isDeleted FROM messages WHERE id = ? AND chatId = ?",
      [input.messageId, input.chatId],
    );
    await this.addons?.cancelLater({
      chatId: input.chatId,
      messageId: input.messageId,
      // It can still be put back.
      markFailed: keepOriginal,
    });
    await deleteMessage(this.store, input.chatId, input.messageId, { keepOriginal });
    this.events.changed("messages", input.chatId);
    // Addons heard of it when it was deleted with Undo.
    if (before?.isDeleted) return;
    this.addons?.emitFeed(
      "message.deleted",
      { chatId: input.chatId, messageId: input.messageId },
      by,
    );
  }

  async restoreMessage(
    input: { chatId: string; messageId: string },
    by: By = { kind: "user" },
  ): Promise<{ wasDeleted: boolean }> {
    this.idle(input.chatId);
    const result = await restoreOriginal(this.store, input.chatId, input.messageId);
    this.events.changed("messages", input.chatId);
    this.events.changed("chats", input.chatId);
    this.addons?.emitFeed(
      result.wasDeleted ? "message.added" : "message.changed",
      { chatId: input.chatId, messageId: input.messageId },
      by,
    );
    return result;
  }

  async selectMessage(
    input: { chatId: string; messageId: string },
    by: By = { kind: "user" },
  ): Promise<void> {
    this.idle(input.chatId);
    await selectMessage(this.store, input.chatId, input.messageId);
    this.events.changed("messages", input.chatId);
    if (this.addons) {
      const tree = await StoryTree.load(this.store, input.chatId);
      const versions = tree.versions(input.messageId);
      const index = versions.findIndex((v) => v.id === input.messageId);
      this.addons.emitFeed(
        "message.versionChosen",
        { chatId: input.chatId, messageId: input.messageId, index, count: versions.length },
        by,
      );
    }
  }

  async setStart(input: { chatId: string; messageId: string | null }): Promise<void> {
    this.idle(input.chatId);
    await chooseStart(this.store, input.chatId, input.messageId);
    this.events.changed("messages", input.chatId);
  }

  // Cast

  async addCharacter(
    input: { chatId: string; characterId: string },
    by: By = { kind: "user" },
  ): Promise<{ id: string }> {
    const character = await this.library.character(input.characterId);
    const cast = await readCast(this.store, input.chatId);
    const now = this.store.now();
    const before = cast.find((m) => m.characterId === character.id);
    if (before && before.leftAt === null) return { id: before.id };
    const id = before?.id ?? this.store.id();
    await this.store.batch([
      before
        ? {
            sql: "UPDATE chat_participants SET leftAt = NULL, isMuted = 0, updatedAt = ? WHERE id = ?",
            params: [now, id],
          }
        : {
            sql: `INSERT INTO chat_participants (id, chatId, kind, role, characterId, name, avatarHash, turnOrder, createdAt, updatedAt)
                  VALUES (?, ?, 'ai', 'npc', ?, ?, ?, ?, ?, ?)`,
            params: [
              id,
              input.chatId,
              character.id,
              character.name,
              character.avatarHash,
              Math.max(0, ...cast.map((m) => m.turnOrder)) + 1,
              now,
              now,
            ],
          },
    ]);
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
    return { id };
  }

  async updateMember(
    input: {
      chatId: string;
      id: string;
      isMuted?: boolean;
      model?: ModelRef | null;
      generation?: Generation;
      color?: CastMember["color"];
    },
    by: By = { kind: "user" },
  ): Promise<void> {
    const sets: Record<string, string | number | null> = {};
    if (input.isMuted !== undefined) sets.isMuted = input.isMuted ? 1 : 0;
    if (input.model !== undefined) {
      sets.connectionId = input.model?.connectionId ?? null;
      sets.modelId = input.model?.modelId ?? null;
    }
    if (input.generation) sets.generationJson = JSON.stringify(input.generation);
    if (input.color !== undefined) sets.color = input.color;
    await this.store.batch([
      updateStatement("chat_participants", input.id, sets, this.store.now()),
    ]);
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
  }

  async reorderCast(
    input: { chatId: string; ids: string[] },
    by: By = { kind: "user" },
  ): Promise<void> {
    await this.store.batch(
      input.ids.map((id, index) => ({
        sql: "UPDATE chat_participants SET turnOrder = ? WHERE id = ? AND chatId = ?",
        params: [index + 1, id, input.chatId],
      })),
    );
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
  }

  async removeMember(
    input: { chatId: string; id: string },
    by: By = { kind: "user" },
  ): Promise<void> {
    this.idle(input.chatId);
    await this.store.batch([
      {
        sql: "UPDATE chat_participants SET leftAt = ? WHERE id = ? AND chatId = ?",
        params: [this.store.now(), input.id, input.chatId],
      },
    ]);
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
  }

  /** Puts a character in the place of one that was deleted from the library. */
  async replaceMember(
    input: { chatId: string; id: string; characterId: string },
    by: By = { kind: "user" },
  ): Promise<void> {
    const character = await this.library.character(input.characterId);
    await this.store.batch([
      updateStatement(
        "chat_participants",
        input.id,
        { characterId: character.id, name: character.name, avatarHash: character.avatarHash },
        this.store.now(),
      ),
    ]);
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
  }

  /** Who the user plays from now on. Earlier messages keep the name they were written under. */
  async setPersona(
    input: { chatId: string; personaId: string | null },
    by: By = { kind: "user" },
  ): Promise<void> {
    const { store } = this;
    const cast = await readCast(store, input.chatId);
    const chosen = await this.human(input.personaId);
    const known = cast.find(
      (m) => m.kind === "human" && m.personaId === chosen.personaId && m.name === chosen.name,
    );
    const now = store.now();
    const id = known?.id ?? store.id();
    await store.batch([
      {
        sql: "UPDATE chat_participants SET leftAt = ? WHERE chatId = ? AND kind = 'human' AND id <> ? AND leftAt IS NULL",
        params: [now, input.chatId, id],
      },
      known
        ? { sql: "UPDATE chat_participants SET leftAt = NULL WHERE id = ?", params: [id] }
        : {
            sql: `INSERT INTO chat_participants (id, chatId, kind, role, personaId, name, avatarHash, turnOrder, createdAt, updatedAt)
                  VALUES (?, ?, 'human', 'player', ?, ?, ?, 0, ?, ?)`,
            params: [id, input.chatId, chosen.personaId, chosen.name, chosen.avatarHash, now, now],
          },
      {
        sql: "UPDATE chats SET activeParticipantId = ?, updatedAt = ? WHERE id = ?",
        params: [id, now, input.chatId],
      },
    ]);
    this.events.changed("cast", input.chatId);
    await this.emitCastChanged(input.chatId, by);
  }

  // Notes and drafts

  async notes(chatId: string): Promise<Note[]> {
    const rows = await this.store.all<{ id: string; text: string; isEnabled: number }>(
      "SELECT id, text, isEnabled FROM chat_notes WHERE chatId = ? ORDER BY sortOrder, createdAt",
      [chatId],
    );
    return rows.map((row) => ({ ...row, isEnabled: row.isEnabled === 1 }));
  }

  async saveNote(input: {
    chatId: string;
    id?: string;
    text: string;
    isEnabled?: boolean;
    /** Where a deleted note stood, as `deleteNote` gave it. Its order is its priority. */
    place?: { sortOrder: number; createdAt: number };
  }) {
    const id = input.id ?? this.store.id();
    const now = this.store.now();
    await this.store.batch([
      {
        sql: `INSERT INTO chat_notes (id, chatId, text, isEnabled, sortOrder, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, coalesce(?, (SELECT count(*) FROM chat_notes WHERE chatId = ?)), ?, ?)
              ON CONFLICT (id) DO UPDATE SET text = excluded.text, isEnabled = excluded.isEnabled, updatedAt = excluded.updatedAt`,
        params: [
          id,
          input.chatId,
          input.text,
          input.isEnabled === false ? 0 : 1,
          input.place?.sortOrder ?? null,
          input.chatId,
          input.place?.createdAt ?? now,
          now,
        ],
      },
    ]);
    this.events.changed("notes", input.chatId);
    return { id };
  }

  /** Gives back where it stood, for putting it back. */
  async deleteNote(input: {
    chatId: string;
    id: string;
  }): Promise<{ sortOrder: number; createdAt: number } | undefined> {
    const place = await this.store.one<{ sortOrder: number; createdAt: number }>(
      "SELECT sortOrder, createdAt FROM chat_notes WHERE id = ? AND chatId = ?",
      [input.id, input.chatId],
    );
    await this.store.batch([{ sql: "DELETE FROM chat_notes WHERE id = ?", params: [input.id] }], {
      erase: true,
    });
    this.events.changed("notes", input.chatId);
    return place;
  }

  private async draft(chatId: string): Promise<Draft> {
    const row = await this.store.one<{ text: string; fileHashesJson: string }>(
      "SELECT text, fileHashesJson FROM drafts WHERE chatId = ?",
      [chatId],
    );
    if (!row) return { text: "", files: [] };
    const files = await this.store.all<{ hash: string; mimeType: string }>(
      "SELECT hash, mimeType FROM files WHERE hash IN (SELECT value FROM json_each(?))",
      [row.fileHashesJson],
    );
    return { text: row.text, files };
  }

  async saveDraft(
    input: { chatId: string; text: string; files: string[] },
    by: By = { kind: "user" },
  ): Promise<void> {
    await this.store.batch([
      input.text || input.files.length > 0
        ? {
            sql: `INSERT INTO drafts (chatId, text, fileHashesJson, updatedAt) VALUES (?, ?, ?, ?)
                  ON CONFLICT (chatId) DO UPDATE SET text = excluded.text, fileHashesJson = excluded.fileHashesJson, updatedAt = excluded.updatedAt`,
            params: [input.chatId, input.text, JSON.stringify(input.files), this.store.now()],
          }
        : { sql: "DELETE FROM drafts WHERE chatId = ?", params: [input.chatId] },
    ]);
    this.addons?.emitFeed("composer.changed", { chatId: input.chatId, text: input.text }, by);
  }

  /** The exact request behind the latest reply. */
  async lastSent(chatId: string): Promise<{ messageId: string; prompt: unknown } | null> {
    const row = await this.store.one<{ messageId: string; promptJson: string }>(
      "SELECT messageId, promptJson FROM sent_prompts WHERE chatId = ?",
      [chatId],
    );
    return row ? { messageId: row.messageId, prompt: JSON.parse(row.promptJson) } : null;
  }
}

function updateStatement(
  table: "chats" | "chat_participants",
  id: string,
  sets: Record<string, string | number | null>,
  now: number,
): SqlStatement {
  const all = { ...sets, updatedAt: now };
  return {
    sql: `UPDATE ${table} SET ${Object.keys(all)
      .map((name) => `${name} = ?`)
      .join(", ")} WHERE id = ?`,
    params: [...Object.values(all), id],
  };
}
