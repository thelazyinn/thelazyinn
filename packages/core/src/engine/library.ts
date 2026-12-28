import type { PlatformBridge, SqlStatement } from "@thelazyinn/platform";
import type { By, PresetControlValues, PresetV1 } from "@thelazyinn/sdk";
import {
  cardIsOptimized,
  cardLooks,
  type LorebookData,
  MAX_CARD_LOOKS,
  readCharacterBook,
  toCharacterBook,
} from "../cards/card.js";
import { isPng } from "../cards/png.js";
import type { Store } from "../db/store.js";
import {
  exportCharacter,
  type ImportChoice,
  importCharacter,
  lorebookStatements,
  readLorebook,
  sha256Hex,
  storeFile,
} from "../library/characters.js";
import { type ConversionNote, convertPreset } from "../presets/convert.js";
import { getBuiltInPresets } from "../presets/defaults.js";
import { validatePresetV1 } from "../presets/schema.js";
import { safeFileName } from "../stories/export.js";
import { BUILT_IN_THEMES, type ThemeV1, ThemeV1Schema } from "../themes/themes.js";
import { hasMatureTag } from "./checks.js";
import { EngineError } from "./errors.js";
import type { Events } from "./events.js";
import type { Pictures } from "./pictures.js";

const MAX_THEME_PICTURE = 10 * 1024 ** 2;

export type CharacterFields = {
  name: string;
  nickname: string;
  description: string;
  personality: string;
  scenario: string;
  greetings: string[];
  exampleDialogue: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  creatorNotes: string;
  tags: string[];
  looks: string;
};
export type Character = CharacterFields & {
  id: string;
  avatarHash: string | null;
  isOptimized: boolean;
};
export type Persona = {
  id: string;
  name: string;
  nickname: string | null;
  description: string;
  looks: string;
  avatarHash: string | null;
};
export type LorebookEntry = {
  id?: string;
  name: string;
  content: string;
  keys: string[];
  isEnabled: boolean;
  rules: Record<string, unknown>;
  priority: number;
  extras?: Record<string, unknown>;
};
export type Lorebook = {
  id: string;
  name: string;
  description: string;
  isGlobal: boolean;
  isEnabled: boolean;
  scanDepth: number | null;
  tokenBudget: number | null;
  recursiveScanning: boolean;
  entries: LorebookEntry[];
  chatIds: string[];
  characterIds: string[];
};
export type SharedFile = { name: string; content: Blob };
export type LibraryKind = "characters" | "personas" | "presets" | "lorebooks" | "themes";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Characters, personas, presets, lorebooks, themes and saved texts. */
export class Library {
  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly events: Events,
    private readonly pictures: Pictures,
  ) {}

  /** Built-in presets and themes are rows like any other, refreshed when the app brings new ones. */
  async seed(): Promise<void> {
    const { store } = this;
    const now = store.now();
    const presets = new Map(
      (
        await store.all<{ id: string; contentHash: string }>("SELECT id, contentHash FROM presets")
      ).map((row) => [row.id, row.contentHash]),
    );
    const statements: SqlStatement[] = [];
    for (const preset of getBuiltInPresets()) {
      const json = JSON.stringify(preset);
      const hash = await sha256Hex(new TextEncoder().encode(json));
      if (presets.get(preset.id) === hash) continue;
      statements.push({
        sql: `INSERT INTO presets (id, name, presetJson, contentHash, isBuiltIn, createdAt, updatedAt) VALUES (?, ?, ?, ?, 1, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, presetJson = excluded.presetJson, contentHash = excluded.contentHash, updatedAt = excluded.updatedAt`,
        params: [preset.id, preset.name, json, hash, now, now],
      });
    }
    const themes = new Map(
      (await store.all<{ id: string; themeJson: string }>("SELECT id, themeJson FROM themes")).map(
        (row) => [row.id, row.themeJson],
      ),
    );
    for (const theme of BUILT_IN_THEMES) {
      const json = JSON.stringify(theme);
      if (themes.get(theme.id) === json) continue;
      statements.push({
        sql: `INSERT INTO themes (id, name, themeJson, isBuiltIn, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, themeJson = excluded.themeJson, updatedAt = excluded.updatedAt`,
        params: [theme.id, theme.name, json, now, now],
      });
    }
    if (statements.length > 0) await store.batch(store.unrecorded(statements));
  }

  // Characters

  async characters(): Promise<
    {
      id: string;
      name: string;
      tags: string[];
      avatarHash: string | null;
      summary: string;
      /** Tagged as such, or the check of the card says so. */
      isNsfw: boolean;
    }[]
  > {
    const rows = await this.store.all<{
      id: string;
      name: string;
      tagsJson: string;
      avatarHash: string | null;
      summary: string | null;
      isNsfw: number;
    }>(
      `SELECT id, name, tagsJson, avatarHash,
              coalesce((SELECT isNsfw FROM card_checks WHERE ownerId = characters.id), 0) AS isNsfw,
              substr(coalesce(nullif(json_extract(cardJson, '$.data.creator_notes'), ''),
                              json_extract(cardJson, '$.data.description')), 1, 240) AS summary
       FROM characters ORDER BY name COLLATE NOCASE`,
    );
    return rows.map(({ tagsJson, summary, isNsfw, ...row }) => {
      const tags = JSON.parse(tagsJson) as string[];
      return { ...row, tags, summary: summary ?? "", isNsfw: isNsfw === 1 || hasMatureTag(tags) };
    });
  }

  async character(id: string): Promise<Character> {
    const row = await this.store.one<{
      id: string;
      name: string;
      nickname: string | null;
      cardJson: string;
      tagsJson: string;
      avatarHash: string | null;
    }>("SELECT id, name, nickname, cardJson, tagsJson, avatarHash FROM characters WHERE id = ?", [
      id,
    ]);
    if (!row) throw new EngineError("NOT_FOUND", "The character doesn't exist");
    const { data } = JSON.parse(row.cardJson) as { data: Record<string, unknown> };
    const others = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
    return {
      id: row.id,
      name: row.name,
      nickname: row.nickname ?? "",
      avatarHash: row.avatarHash,
      tags: JSON.parse(row.tagsJson) as string[],
      description: str(data.description),
      personality: str(data.personality),
      scenario: str(data.scenario),
      greetings: [data.first_mes, ...others].map(str).filter((text) => text.trim()),
      exampleDialogue: str(data.mes_example),
      systemPrompt: str(data.system_prompt),
      postHistoryInstructions: str(data.post_history_instructions),
      creatorNotes: str(data.creator_notes),
      looks: cardLooks(data),
      isOptimized: cardIsOptimized(data),
    };
  }

  /** Saves the fields the editor shows and keeps everything else the card had. */
  async saveCharacter(
    input: CharacterFields & {
      id?: string;
      copyFromId?: string;
      avatar?: Blob | null;
      isOptimized?: boolean;
    },
  ) {
    const name = input.name.trim();
    if (!name) throw new EngineError("INVALID", "A character needs a name");
    const { store } = this;
    const now = store.now();
    const sourceId = input.id ?? input.copyFromId;
    const old = sourceId
      ? await store.one<{ cardJson: string; avatarHash: string | null }>(
          "SELECT cardJson, avatarHash FROM characters WHERE id = ?",
          [sourceId],
        )
      : undefined;
    if (sourceId && !old) throw new EngineError("NOT_FOUND", "The character doesn't exist");
    const card = (
      old ? JSON.parse(old.cardJson) : { spec: "chara_card_v2", spec_version: "2.0", data: {} }
    ) as { data: Record<string, unknown> };
    const extensions = isRecord(card.data.extensions) ? card.data.extensions : {};
    const lazyinn = isRecord(extensions.lazyinn) ? extensions.lazyinn : {};
    const looks = input.looks.trim();
    if (looks.length > MAX_CARD_LOOKS) {
      throw new EngineError("INVALID", `Looks can be at most ${MAX_CARD_LOOKS} characters`);
    }
    const { looks: _oldLooks, optimized: oldOptimized, ...otherLazyinn } = lazyinn;
    const optimized =
      input.isOptimized === undefined ? oldOptimized : input.isOptimized ? 1 : undefined;
    const nextLazyinn = {
      ...otherLazyinn,
      ...(looks && { looks }),
      ...(optimized === 1 && { optimized: 1 }),
    };
    const { lazyinn: _oldLazyinn, ...otherExtensions } = extensions;
    const nextExtensions =
      Object.keys(nextLazyinn).length > 0
        ? { ...otherExtensions, lazyinn: nextLazyinn }
        : otherExtensions;
    card.data = {
      ...card.data,
      extensions: nextExtensions,
      name,
      nickname: input.nickname || undefined,
      description: input.description,
      personality: input.personality,
      scenario: input.scenario,
      first_mes: input.greetings[0] ?? "",
      alternate_greetings: input.greetings.slice(1),
      mes_example: input.exampleDialogue,
      system_prompt: input.systemPrompt,
      post_history_instructions: input.postHistoryInstructions,
      creator_notes: input.creatorNotes,
      tags: input.tags,
    };
    const statements: SqlStatement[] = [];
    const avatarHash = await this.avatar(input.avatar, old?.avatarHash ?? null, statements);
    const id = input.id ?? store.id();
    statements.push({
      sql: `INSERT INTO characters (id, name, nickname, cardJson, tagsJson, avatarHash, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, nickname = excluded.nickname, cardJson = excluded.cardJson,
              tagsJson = excluded.tagsJson, avatarHash = excluded.avatarHash, updatedAt = excluded.updatedAt`,
      params: [
        id,
        name,
        input.nickname || null,
        JSON.stringify(card),
        JSON.stringify(input.tags),
        avatarHash,
        now,
        now,
      ],
    });
    if (input.id) {
      statements.push(
        ...store.unrecorded([
          {
            sql: "UPDATE chat_participants SET name = ?, avatarHash = ?, updatedAt = ? WHERE characterId = ?",
            params: [name, avatarHash, now, id],
          },
        ]),
      );
    } else if (input.copyFromId) {
      const links = await store.all<{ lorebookId: string; isFromCard: number }>(
        "SELECT lorebookId, isFromCard FROM lorebook_links WHERE characterId = ?",
        [input.copyFromId],
      );
      for (const link of links) {
        statements.push({
          sql: "INSERT INTO lorebook_links (id, lorebookId, characterId, isFromCard, createdAt) VALUES (?, ?, ?, ?, ?)",
          params: [store.id(), link.lorebookId, id, link.isFromCard, now],
        });
      }
    }
    await store.batch(statements);
    this.events.changed("characters", id);
    return { id };
  }

  private async avatar(
    picture: Blob | null | undefined,
    old: string | null,
    statements: SqlStatement[],
  ): Promise<string | null> {
    if (picture === undefined) return old;
    if (picture === null) return null;
    const clean = await this.pictures.prepare(picture, { maxSize: 1024, type: "image/png" });
    const saved = await storeFile(
      this.store,
      this.platform.files,
      new Uint8Array(await clean.arrayBuffer()),
      clean.type,
    );
    statements.push(saved.statement);
    return saved.hash;
  }

  /** Stories keep the name and picture; the app asks for a replacement before the next reply. */
  async deleteCharacter(id: string): Promise<void> {
    const books = await this.store.all<{ lorebookId: string }>(
      `SELECT lorebookId FROM lorebook_links l WHERE characterId = ? AND isFromCard = 1
         AND NOT EXISTS (SELECT 1 FROM lorebook_links o WHERE o.lorebookId = l.lorebookId AND o.id <> l.id)`,
      [id],
    );
    await this.store.batch(
      [
        { sql: "DELETE FROM lorebook_links WHERE characterId = ?", params: [id] },
        ...books.flatMap(({ lorebookId }) => deleteBook(lorebookId)),
        ...this.store.unrecorded([
          {
            sql: "UPDATE chat_participants SET characterId = NULL WHERE characterId = ?",
            params: [id],
          },
        ]),
        { sql: "DELETE FROM pictures WHERE characterId = ?", params: [id] },
        {
          sql: "DELETE FROM voices WHERE ownerKind = 'character' AND ownerId = ?",
          params: [id],
        },
        { sql: "DELETE FROM card_checks WHERE ownerId = ?", params: [id] },
        { sql: "DELETE FROM characters WHERE id = ?", params: [id] },
      ],
      { erase: true },
    );
    this.events.changed("characters", id);
    this.events.changed("lorebooks");
  }

  // Personas

  personas(): Promise<Persona[]> {
    return this.store.all<Persona>(
      "SELECT id, name, nickname, description, looks, avatarHash FROM personas ORDER BY name COLLATE NOCASE",
    );
  }

  async savePersona(input: {
    id?: string;
    name: string;
    nickname?: string | null;
    description: string;
    looks?: string;
    avatar?: Blob | null;
  }) {
    const name = input.name.trim();
    if (!name) throw new EngineError("INVALID", "A persona needs a name");
    if ((input.looks ?? "").length > MAX_CARD_LOOKS) {
      throw new EngineError("INVALID", `Looks can be at most ${MAX_CARD_LOOKS} characters`);
    }
    const { store } = this;
    const old = input.id
      ? await store.one<{ avatarHash: string | null; looks: string }>(
          "SELECT avatarHash, looks FROM personas WHERE id = ?",
          [input.id],
        )
      : undefined;
    const statements: SqlStatement[] = [];
    const avatarHash = await this.avatar(input.avatar, old?.avatarHash ?? null, statements);
    const id = input.id ?? store.id();
    const now = store.now();
    statements.push({
      sql: `INSERT INTO personas (id, name, nickname, description, looks, avatarHash, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, nickname = excluded.nickname, description = excluded.description,
              looks = excluded.looks, avatarHash = excluded.avatarHash, updatedAt = excluded.updatedAt`,
      params: [
        id,
        name,
        input.nickname || null,
        input.description,
        input.looks ?? old?.looks ?? "",
        avatarHash,
        now,
        now,
      ],
    });
    if (input.id) {
      statements.push(
        ...store.unrecorded([
          {
            sql: "UPDATE chat_participants SET name = ?, avatarHash = ?, updatedAt = ? WHERE personaId = ? AND leftAt IS NULL",
            params: [name, avatarHash, now, id],
          },
        ]),
      );
    }
    await store.batch(statements);
    this.events.changed("personas", id);
    return { id };
  }

  async deletePersona(id: string): Promise<void> {
    await this.store.batch(
      [
        ...this.store.unrecorded([
          {
            sql: "UPDATE chat_participants SET personaId = NULL WHERE personaId = ?",
            params: [id],
          },
        ]),
        { sql: "DELETE FROM pictures WHERE personaId = ?", params: [id] },
        { sql: "DELETE FROM voices WHERE ownerKind = 'persona' AND ownerId = ?", params: [id] },
        { sql: "DELETE FROM card_checks WHERE ownerId = ?", params: [id] },
        { sql: "DELETE FROM personas WHERE id = ?", params: [id] },
        ...forget("defaultPersonaId", id),
      ],
      { erase: true },
    );
    this.events.changed("personas", id);
    this.events.changed("settings");
  }

  // Presets

  async presets() {
    const rows = await this.store.all<{
      id: string;
      name: string;
      isBuiltIn: number;
      description: string | null;
    }>(
      `SELECT id, name, isBuiltIn, json_extract(presetJson, '$.description') AS description
       FROM presets ORDER BY isBuiltIn DESC, name COLLATE NOCASE`,
    );
    return rows.map((row) => ({
      ...row,
      isBuiltIn: row.isBuiltIn === 1,
      description: row.description ?? "",
    }));
  }

  async preset(id: string) {
    const row = await this.store.one<{
      presetJson: string;
      userDefaultsJson: string;
      isBuiltIn: number;
    }>("SELECT presetJson, userDefaultsJson, isBuiltIn FROM presets WHERE id = ?", [id]);
    if (!row) throw new EngineError("NOT_FOUND", "The preset doesn't exist");
    return {
      id,
      preset: JSON.parse(row.presetJson) as PresetV1,
      defaults: JSON.parse(row.userDefaultsJson) as PresetControlValues,
      isBuiltIn: row.isBuiltIn === 1,
    };
  }

  async savePreset(input: { id?: string; preset: unknown; origin?: unknown; by?: By }) {
    const checked = validatePresetV1(input.preset);
    if (!checked.ok) {
      const issue = checked.issues[0];
      throw new EngineError("INVALID", `${issue?.path.join(".") ?? ""}: ${issue?.message ?? ""}`);
    }
    const { store } = this;
    if (input.id) {
      const old = await store.one<{ isBuiltIn: number }>(
        "SELECT isBuiltIn FROM presets WHERE id = ?",
        [input.id],
      );
      if (old?.isBuiltIn) throw new EngineError("INVALID", "Copy a built-in preset to change it");
    }
    const id = input.id ?? store.id();
    const json = JSON.stringify({ ...checked.preset, id });
    const hash = await sha256Hex(new TextEncoder().encode(json));
    const now = store.now();
    await store.batch([
      {
        sql: `INSERT INTO presets (id, name, presetJson, contentHash, originJson, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, presetJson = excluded.presetJson, contentHash = excluded.contentHash, updatedAt = excluded.updatedAt`,
        params: [
          id,
          checked.preset.name,
          json,
          hash,
          input.origin ? JSON.stringify(input.origin) : null,
          now,
          now,
        ],
      },
    ]);
    if (input.by) this.events.changedBy("presets", input.by, id);
    else this.events.changed("presets", id);
    return { id };
  }

  /** The user's own starting values for a preset's controls. */
  async savePresetDefaults(id: string, values: PresetControlValues): Promise<void> {
    await this.store.batch([
      {
        sql: "UPDATE presets SET userDefaultsJson = ?, updatedAt = ? WHERE id = ?",
        params: [JSON.stringify(values), this.store.now(), id],
      },
    ]);
    this.events.changed("presets", id);
  }

  async deletePreset(id: string, by?: By): Promise<void> {
    if ((await this.preset(id)).isBuiltIn) {
      throw new EngineError("INVALID", "Built-in presets can't be deleted");
    }
    await this.store.batch([
      ...this.store.unrecorded([
        {
          sql: "UPDATE chats SET presetId = NULL, presetValuesJson = '{}' WHERE presetId = ?",
          params: [id],
        },
      ]),
      { sql: "DELETE FROM preset_addons WHERE presetId = ?", params: [id] },
      { sql: "DELETE FROM presets WHERE id = ?", params: [id] },
      ...forget("defaultPresetId", id),
    ]);
    if (by) this.events.changedBy("presets", by, id);
    else this.events.changed("presets", id);
    this.events.changed("settings");
  }

  // Lorebooks

  async lorebooks() {
    const rows = await this.store.all<{
      id: string;
      name: string;
      description: string;
      isGlobal: number;
      isEnabled: number;
      entries: number;
    }>(
      `SELECT id, name, description, isGlobal, isEnabled,
              (SELECT count(*) FROM lorebook_entries e WHERE e.lorebookId = b.id) AS entries
       FROM lorebooks b ORDER BY name COLLATE NOCASE`,
    );
    return rows.map((row) => ({
      ...row,
      isGlobal: row.isGlobal === 1,
      isEnabled: row.isEnabled === 1,
    }));
  }

  async lorebook(id: string): Promise<Lorebook> {
    const book = await readLorebook(this.store, id);
    const row = await this.store.one<{ isGlobal: number; isEnabled: number }>(
      "SELECT isGlobal, isEnabled FROM lorebooks WHERE id = ?",
      [id],
    );
    const links = await this.store.all<{ chatId: string | null; characterId: string | null }>(
      "SELECT chatId, characterId FROM lorebook_links WHERE lorebookId = ?",
      [id],
    );
    return {
      id,
      name: book.name,
      description: book.description,
      isGlobal: row?.isGlobal === 1,
      isEnabled: row?.isEnabled === 1,
      scanDepth: book.scanDepth,
      tokenBudget: book.tokenBudget,
      recursiveScanning: book.recursiveScanning,
      entries: book.entries,
      chatIds: links.flatMap((link) => link.chatId ?? []),
      characterIds: links.flatMap((link) => link.characterId ?? []),
    };
  }

  /** The books used in one story: everywhere, linked to it, or linked to someone in it. */
  async lorebooksFor(chatId: string): Promise<Lorebook[]> {
    const rows = await this.store.all<{ id: string }>(
      `SELECT b.id FROM lorebooks b WHERE b.isEnabled = 1 AND (b.isGlobal = 1 OR EXISTS (
         SELECT 1 FROM lorebook_links l WHERE l.lorebookId = b.id AND (l.chatId = ?1 OR l.characterId IN (
           SELECT characterId FROM chat_participants WHERE chatId = ?1 AND leftAt IS NULL AND characterId IS NOT NULL))))
       ORDER BY b.name COLLATE NOCASE, b.id`,
      [chatId],
    );
    return Promise.all(rows.map((row) => this.lorebook(row.id)));
  }

  async saveLorebook(
    input: Omit<Lorebook, "id" | "chatIds" | "characterIds"> & {
      id?: string;
      origin?: unknown;
      by?: By;
    },
  ) {
    const name = input.name.trim();
    if (!name) throw new EngineError("INVALID", "A lorebook needs a name");
    const { store } = this;
    const id = input.id ?? store.id();
    const now = store.now();
    const old = input.id
      ? await store.one<{ extrasJson: string }>("SELECT extrasJson FROM lorebooks WHERE id = ?", [
          id,
        ])
      : undefined;
    if (input.id && !old) throw new EngineError("NOT_FOUND", "The lorebook doesn't exist");
    const data: LorebookData = {
      name,
      description: input.description,
      scanDepth: input.scanDepth,
      tokenBudget: input.tokenBudget,
      recursiveScanning: input.recursiveScanning,
      extras: JSON.parse(old?.extrasJson ?? "{}"),
      entries: input.entries.map((entry, index) => ({
        name: entry.name,
        content: entry.content,
        keys: entry.keys,
        isEnabled: entry.isEnabled,
        rules: entry.rules,
        priority: entry.priority,
        sortOrder: index,
        extras: entry.extras ?? {},
      })),
    };
    const [create, ...entries] = lorebookStatements(store, id, data, now);
    await store.batch([
      ...(old
        ? [
            {
              sql: `UPDATE lorebooks SET name = ?, description = ?, scanDepth = ?, tokenBudget = ?, recursiveScanning = ?, updatedAt = ? WHERE id = ?`,
              params: [
                name,
                data.description,
                data.scanDepth,
                data.tokenBudget,
                data.recursiveScanning ? 1 : 0,
                now,
                id,
              ],
            },
            { sql: "DELETE FROM lorebook_entries WHERE lorebookId = ?", params: [id] },
          ]
        : [create as SqlStatement]),
      ...entries,
      {
        sql: "UPDATE lorebooks SET isGlobal = ?, isEnabled = ?, originJson = coalesce(?, originJson) WHERE id = ?",
        params: [
          input.isGlobal ? 1 : 0,
          input.isEnabled ? 1 : 0,
          input.origin ? JSON.stringify(input.origin) : null,
          id,
        ],
      },
    ]);
    if (input.by) this.events.changedBy("lorebooks", input.by, id);
    else this.events.changed("lorebooks", id);
    return { id };
  }

  async setLorebookLinks(input: {
    id: string;
    isGlobal?: boolean;
    chatIds?: string[];
    characterIds?: string[];
  }): Promise<void> {
    const { store } = this;
    const statements: SqlStatement[] = [];
    if (input.isGlobal !== undefined) {
      statements.push({
        sql: "UPDATE lorebooks SET isGlobal = ? WHERE id = ?",
        params: [input.isGlobal ? 1 : 0, input.id],
      });
    }
    for (const [column, ids] of [
      ["chatId", input.chatIds],
      ["characterId", input.characterIds],
    ] as const) {
      if (!ids) continue;
      const list = JSON.stringify(ids);
      statements.push(
        {
          sql: `DELETE FROM lorebook_links WHERE lorebookId = ? AND ${column} IS NOT NULL AND ${column} NOT IN (SELECT value FROM json_each(?))`,
          params: [input.id, list],
        },
        ...ids.map((id) => ({
          sql: `INSERT INTO lorebook_links (id, lorebookId, ${column}, createdAt) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
          params: [store.id(), input.id, id, store.now()],
        })),
      );
    }
    if (statements.length > 0) await store.batch(statements);
    this.events.changed("lorebooks", input.id);
  }

  async deleteLorebook(id: string, by?: By): Promise<void> {
    await this.store.batch(deleteBook(id), { erase: true });
    if (by) this.events.changedBy("lorebooks", by, id);
    else this.events.changed("lorebooks", id);
  }

  // Themes

  async themes() {
    const rows = await this.store.all<{
      id: string;
      themeJson: string;
      isBuiltIn: number;
      backgroundHash: string | null;
    }>(
      "SELECT id, themeJson, isBuiltIn, backgroundHash FROM themes ORDER BY isBuiltIn DESC, rowid",
    );
    return rows.map((row) => ({
      id: row.id,
      theme: JSON.parse(row.themeJson) as ThemeV1,
      isBuiltIn: row.isBuiltIn === 1,
      backgroundHash: row.backgroundHash,
    }));
  }

  async saveTheme(input: {
    id?: string;
    theme: unknown;
    background?: Blob | null;
    origin?: unknown;
  }) {
    const checked = ThemeV1Schema.safeParse(input.theme);
    if (!checked.success) {
      throw new EngineError("INVALID", checked.error.issues[0]?.message ?? "The theme isn't valid");
    }
    const { store } = this;
    const old = input.id
      ? await store.one<{ isBuiltIn: number; backgroundHash: string | null }>(
          "SELECT isBuiltIn, backgroundHash FROM themes WHERE id = ?",
          [input.id],
        )
      : undefined;
    if (old?.isBuiltIn) throw new EngineError("INVALID", "Copy a built-in theme to change it");
    const id = input.id ?? store.id();
    const now = store.now();
    const statements: SqlStatement[] = [];
    let backgroundHash = input.background === null ? null : (old?.backgroundHash ?? null);
    if (input.background) {
      if (input.background.size > MAX_THEME_PICTURE) {
        throw new EngineError("INVALID_FILE", "The background picture is larger than 10 MB");
      }
      const clean = await this.pictures.prepare(input.background, { maxSize: 2560 });
      const saved = await storeFile(
        store,
        this.platform.files,
        new Uint8Array(await clean.arrayBuffer()),
        clean.type,
      );
      statements.push(saved.statement);
      backgroundHash = saved.hash;
    }
    statements.push({
      sql: `INSERT INTO themes (id, name, themeJson, backgroundHash, originJson, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, themeJson = excluded.themeJson, backgroundHash = excluded.backgroundHash, updatedAt = excluded.updatedAt`,
      params: [
        id,
        checked.data.name,
        JSON.stringify({ ...checked.data, id }),
        backgroundHash,
        input.origin ? JSON.stringify(input.origin) : null,
        now,
        now,
      ],
    });
    await store.batch(statements);
    this.events.changed("themes", id);
    return { id };
  }

  async deleteTheme(id: string): Promise<void> {
    await this.store.batch([
      { sql: "DELETE FROM themes WHERE id = ? AND isBuiltIn = 0", params: [id] },
      ...forget("themeId", id),
    ]);
    this.events.changed("themes", id);
    this.events.changed("settings");
  }

  // Saved texts

  savedTexts() {
    return this.store.all<{ id: string; name: string; text: string }>(
      "SELECT id, name, text FROM saved_texts ORDER BY name COLLATE NOCASE",
    );
  }

  async saveText(input: { id?: string; name: string; text: string }) {
    const name = input.name.trim();
    if (!name) throw new EngineError("INVALID", "A saved text needs a name");
    const id = input.id ?? this.store.id();
    const now = this.store.now();
    await this.store.batch([
      {
        sql: `INSERT INTO saved_texts (id, name, text, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, text = excluded.text, updatedAt = excluded.updatedAt`,
        params: [id, name, input.text, now, now],
      },
    ]);
    this.events.changed("savedTexts", id);
    return { id };
  }

  async deleteText(id: string): Promise<void> {
    await this.store.batch([{ sql: "DELETE FROM saved_texts WHERE id = ?", params: [id] }], {
      erase: true,
    });
    this.events.changed("savedTexts", id);
  }

  // Sharing

  async usedBy(kind: LibraryKind | "connections" | "folders", id: string): Promise<number> {
    const where = {
      characters:
        "SELECT count(DISTINCT chatId) AS n FROM chat_participants WHERE characterId = ?1",
      personas: "SELECT count(DISTINCT chatId) AS n FROM chat_participants WHERE personaId = ?1",
      presets: "SELECT count(*) AS n FROM chats WHERE presetId = ?1",
      lorebooks:
        "SELECT count(*) AS n FROM lorebook_links WHERE lorebookId = ?1 AND chatId IS NOT NULL",
      themes: "SELECT 0 AS n WHERE ?1 IS NOT NULL",
      connections: `SELECT count(*) AS n FROM chats c WHERE connectionId = ?1 OR EXISTS
        (SELECT 1 FROM chat_participants p WHERE p.chatId = c.id AND p.connectionId = ?1)`,
      folders: "SELECT count(*) AS n FROM chats WHERE folderId = ?1",
    }[kind];
    return (await this.store.one<{ n: number }>(where, [id]))?.n ?? 0;
  }

  async exportItem(input: {
    kind: Exclude<LibraryKind, "personas">;
    id: string;
    format?: "png" | "json";
  }): Promise<SharedFile> {
    const json = (name: string, value: unknown): SharedFile => ({
      name,
      content: new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" }),
    });
    if (input.kind === "characters") {
      const out = await exportCharacter(
        this.store,
        this.platform.files,
        input.id,
        input.format ?? "png",
      );
      return {
        name: out.name,
        content: new Blob([out.bytes as Uint8Array<ArrayBuffer>], { type: out.mimeType }),
      };
    }
    if (input.kind === "presets") {
      const { preset } = await this.preset(input.id);
      return json(`${safeFileName(preset.name, "preset")}.preset.json`, preset);
    }
    if (input.kind === "lorebooks") {
      const book = await readLorebook(this.store, input.id);
      return json(`${safeFileName(book.name, "lorebook")}.lorebook.json`, {
        spec: "lorebook_v3",
        data: toCharacterBook(book),
      });
    }
    const found = (await this.themes()).find((theme) => theme.id === input.id);
    if (!found) throw new EngineError("NOT_FOUND", "The theme doesn't exist");
    const blob = found.backgroundHash
      ? await this.platform.files.get(found.backgroundHash)
      : undefined;
    const background = blob && {
      mimeType: blob.type || "image/webp",
      data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
    };
    return json(`${safeFileName(found.theme.name, "theme")}.theme.json`, {
      ...found.theme,
      ...(background && { background }),
    });
  }

  /** Reads any shared file and adds it to the right shelf. */
  async importItem(
    file: SharedFile,
    options: { choice?: ImportChoice; origin?: unknown } = {},
  ): Promise<{ kind: LibraryKind; id: string; name: string; notes?: ConversionNote[] }> {
    const bytes = new Uint8Array(await file.content.arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    const origin = options.origin ?? { kind: "file", sha256 };
    if (isPng(bytes)) return this.importCard(bytes, options.choice);
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch (cause) {
      throw new EngineError("INVALID_FILE", "The app can't read this kind of file", { cause });
    }
    if (!isRecord(raw)) throw new EngineError("INVALID_FILE", "There is nothing to import here");
    const refuse = (error: unknown): never => {
      throw new EngineError("INVALID_FILE", (error as Error).message, { cause: error });
    };
    if (String(raw.schemaVersion).startsWith("lazyinn-preset/")) {
      const { id } = await this.savePreset({ preset: raw, origin }).catch(refuse);
      return { kind: "presets", id, name: str(raw.name) };
    }
    if (String(raw.schemaVersion).startsWith("lazyinn-theme/")) {
      const { background, ...theme } = raw;
      const picture =
        isRecord(background) && typeof background.data === "string"
          ? new Blob([base64ToBytes(background.data)], { type: str(background.mimeType) })
          : undefined;
      const { id } = await this.saveTheme({ theme, background: picture, origin }).catch(refuse);
      return { kind: "themes", id, name: str(theme.name) };
    }
    const book = readLorebookFile(raw, file.name.replace(/(\.lorebook)?\.json$/i, ""));
    if (book) {
      const { id } = await this.saveLorebook({
        ...book,
        isGlobal: false,
        isEnabled: true,
        origin,
      }).catch(refuse);
      return { kind: "lorebooks", id, name: book.name };
    }
    if (Array.isArray(raw.prompts)) return this.importOtherPreset(raw, file.name, origin);
    return this.importCard(bytes, options.choice);
  }

  /** A preset made for SillyTavern or NemoEngine, converted. Says what couldn't be carried over. */
  private async importOtherPreset(raw: unknown, fileName: string, origin: unknown) {
    const name = fileName
      .replace(/\.json$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    const result = convertPreset(raw, name || "Imported preset");
    if (!result.ok) throw new EngineError("INVALID_FILE", result.error);
    const { preset, notes } = result.conversion;
    const { id } = await this.savePreset({ preset, origin }).catch((cause) => {
      throw new EngineError("INVALID_FILE", (cause as Error).message, { cause });
    });
    return { kind: "presets" as const, id, name: preset.name, notes: [...notes] };
  }

  private async importCard(bytes: Uint8Array, choice: ImportChoice | undefined) {
    const { characterId, card } = await importCharacter(
      this.store,
      this.platform.files,
      bytes,
      choice,
    );
    this.events.changed("characters", characterId);
    if (card.lorebook) this.events.changed("lorebooks");
    return { kind: "characters" as const, id: characterId, name: card.name };
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch (cause) {
    throw new EngineError("INVALID_FILE", "The picture in this file is damaged", { cause });
  }
}

export const deleteBook = (id: string): SqlStatement[] =>
  [
    "DELETE FROM lorebook_links WHERE lorebookId = ?",
    "DELETE FROM lorebook_entries WHERE lorebookId = ?",
    "DELETE FROM lorebooks WHERE id = ?",
  ].map((sql) => ({ sql, params: [id] }));

const forget = (key: string, id: string): SqlStatement[] => [
  {
    sql: "DELETE FROM settings WHERE key = ? AND valueJson = ?",
    params: [key, JSON.stringify(id)],
  },
];

/** A `lorebook_v3` file, a bare card lorebook, or SillyTavern's world info. */
function readLorebookFile(raw: Record<string, unknown>, fallbackName: string): LorebookData | null {
  const inner = raw.spec === "lorebook_v3" && isRecord(raw.data) ? raw.data : raw;
  if (Array.isArray(inner.entries)) return readCharacterBook(inner, fallbackName);
  if (!isRecord(inner.entries)) return null;
  const entries = Object.values(inner.entries)
    .filter(isRecord)
    .map((entry) => ({
      keys: entry.key,
      secondary_keys: entry.keysecondary,
      selective: entry.selective,
      constant: entry.constant,
      content: entry.content,
      comment: entry.comment,
      enabled: entry.disable !== true,
      insertion_order: entry.order,
      case_sensitive: entry.caseSensitive ?? undefined,
      position: entry.position === 1 ? "after_char" : "before_char",
    }));
  return readCharacterBook(
    {
      name: inner.name,
      description: inner.description,
      scan_depth: inner.scan_depth,
      token_budget: inner.token_budget,
      recursive_scanning: inner.recursive_scanning,
      entries,
    },
    fallbackName,
  );
}
