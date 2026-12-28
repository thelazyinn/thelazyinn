/**
 * How every table syncs, for knapsync. A table or column is either described here or listed as
 * staying on the device, and a test fails when one is neither.
 */
import type { Link, RowValue, SyncKind, SyncTable } from "knapsync";
import { type MessagePart, searchTextOf } from "../db/store.js";
import { deleteBook } from "../engine/library.js";
import { deleteChatStatements } from "../stories/chats.js";

/** How the app looks is chosen on each device. These sit in `settings` all the same. */
export const DEVICE_LOOK_SETTINGS = [
  "themeId",
  "mode",
  "uiFont",
  "readingFont",
  "chatStyle",
] as const;

/** Tables that never leave the device. `message_search` fills itself. */
export const LOCAL_TABLES = [
  "device_settings",
  "model_catalog",
  "drafts",
  "sent_prompts",
  "addon_windows",
  "addon_files",
  "card_checks",
] as const;

/** Columns of synced tables that stay on the device, or are worked out on each one. */
export const LOCAL_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  messages: ["seq", "searchText"],
  message_originals: ["sentPromptJson"],
  addons: [
    "approvedJson",
    "pendingPackageHash",
    "isBundled",
    "isEnabled",
    "lastErrorJson",
    "allowAutoOpen",
  ],
  model_settings: ["sizeCorrection"],
  synced_secrets: ["appliedAt"],
};

export const FILE_TABLE = {
  table: "files",
  hash: "hash",
  columns: ["mimeType", "byteSize", "width", "height", "createdAt"],
};

/**
 * The addon value that says "this addon's data was erased here", with when. The rows in stories
 * and presets are removed unrecorded, so each device removes its own when this reaches it.
 */
export const ERASED = "$erased";

const eraseAddonData = (ids: string[]) =>
  ["node_state", "chat_addons", "preset_addons"].map((table) => ({
    sql: `DELETE FROM ${table} WHERE EXISTS (SELECT 1 FROM addon_storage e
          WHERE e.addonId = ${table}.addonId AND e.scope = 'kv' AND e.key = '${ERASED}'
            AND e.addonId || '/' || e.key IN (SELECT value FROM json_each(?))
            AND ${table}.updatedAt <= CAST(e.valueJson AS INTEGER))`,
    params: inJson(ids),
  }));

/**
 * Addresses that only mean something on one device or network, such as a model run on this
 * computer. A connection to one stays where it was made.
 */
export const LOCAL_ADDRESS = (() => {
  const host = (name: string) => [`%://${name}`, `%://${name}:%`, `%://${name}/%`];
  const patterns = [
    ...host("localhost"),
    ...host("[::1]"),
    ...host("0.0.0.0"),
    ...[".local", ".lan", ".internal", ".home.arpa"].flatMap((end) => [
      `%${end}`,
      `%${end}:%`,
      `%${end}/%`,
    ]),
    "%://[fc%",
    "%://[fd%",
    "%://[fe80:%",
    ...Array.from({ length: 64 }, (_, n) => `%://100.${64 + n}.%`),
    "%://127.%",
    "%://10.%",
    "%://192.168.%",
    "%://169.254.%",
    ...Array.from({ length: 16 }, (_, n) => `%://172.${16 + n}.%`),
  ];
  return patterns.map((pattern) => `$row.baseUrl LIKE '${pattern}'`).join(" OR ");
})();

const RANDOM_ID = "lower(hex(randomblob(16)))";

const toConnection: Link = {
  column: "connectionId",
  to: "connections",
  missing: "null",
  with: { modelId: "NULL" },
};
const nullWhenGone = (column: string, to: string): Link => ({ column, to, missing: "null" });
const dropWhenGone = (column: string, to: string): Link => ({ column, to, missing: "dropRow" });

/** A table with an `id`, whose rows are items of their own. */
function own(table: string, columns: string[], more: Partial<SyncTable> = {}): SyncTable {
  return { table, key: ["id"], item: "$row.id", columns, stamp: ["updatedAt"], ...more };
}

const pictures = (item: string, where: string, links: Link[]): SyncTable => ({
  table: "pictures",
  key: ["id"],
  item,
  where,
  links,
  columns: [
    "hash",
    "chatId",
    "messageId",
    "characterId",
    "personaId",
    "kind",
    "madeBy",
    "requestJson",
    "writerId",
    "painterId",
    "modelId",
    "width",
    "height",
    "createdAt",
  ],
});

const voices = (owner: "story" | "character" | "persona"): SyncTable => ({
  table: "voices",
  key: ["ownerKind", "ownerId", "voiceSet"],
  item: "$row.ownerId",
  where: `$row.ownerKind = '${owner}'`,
  columns: ["voice", "isGuess"],
  stamp: ["updatedAt"],
});

const inJson = (ids: string[]) => [JSON.stringify(ids)];

/** Stories show their own copy of a name and picture, so it is refreshed from the source. */
const copyToCast =
  (table: string, column: string, more = "") =>
  (ids: string[]) => [
    {
      sql: `UPDATE chat_participants SET name = s.name, avatarHash = s.avatarHash FROM ${table} s
          WHERE chat_participants.${column} = s.id AND s.id IN (SELECT value FROM json_each(?))${more}`,
      params: inJson(ids),
    },
  ];

const story = (newId: () => string): SyncKind => ({
  kind: "story",
  conflict: "ask",
  removal: "deleted",
  delete: deleteChatStatements,
  busy: `SELECT DISTINCT chatId AS id FROM messages WHERE status = 'streaming'
         OR (isDeleted = 0 AND (partsJson LIKE '%"status":"running"%' OR partsJson LIKE '%"status":"starting"%'))`,
  // The other side's version of a message becomes a swipe beside ours. Everything else of the
  // story stays as ours.
  keepBoth: (_ours: RowValue, theirs: RowValue) =>
    theirs.table === "messages" ? { ...theirs, key: [newId()] } : null,
  after: (ids) => [
    {
      sql: `INSERT OR IGNORE INTO message_files (messageId, hash)
            SELECT m.id, json_extract(p.value, '$.hash') FROM messages m, json_each(m.partsJson) p
            WHERE m.chatId IN (SELECT value FROM json_each(?)) AND json_extract(p.value, '$.type') = 'image'
              AND json_extract(p.value, '$.hash') IN (SELECT hash FROM files)`,
      params: inJson(ids),
    },
  ],
  tables: [
    own(
      "chats",
      [
        "title",
        "titleSource",
        "folderId",
        "pinnedAt",
        "archivedAt",
        "activeParticipantId",
        "presetId",
        "presetValuesJson",
        "connectionId",
        "modelId",
        "generationJson",
        "memoryLimit",
        "autoMoveStart",
        "takeoverAddonId",
        "aiPictures",
        "createdAt",
      ],
      {
        position: ["currentLeafId", "lastRootId", "lastActivityAt"],
        fill: { lastActivityAt: "0" },
        links: [
          nullWhenGone("folderId", "folders"),
          { ...nullWhenGone("presetId", "presets"), with: { presetValuesJson: "'{}'" } },
          toConnection,
        ],
      },
    ),
    own(
      "chat_participants",
      [
        "chatId",
        "kind",
        "role",
        "characterId",
        "personaId",
        "name",
        "avatarHash",
        "turnOrder",
        "isMuted",
        "connectionId",
        "modelId",
        "generationJson",
        "color",
        "leftAt",
        "createdAt",
      ],
      {
        item: "$row.chatId",
        links: [
          nullWhenGone("characterId", "characters"),
          nullWhenGone("personaId", "personas"),
          toConnection,
        ],
      },
    ),
    own(
      "messages",
      [
        "chatId",
        "parentMessageId",
        "participantId",
        "role",
        "status",
        "partsJson",
        "errorJson",
        "contextStartId",
        "connectionId",
        "modelId",
        "presetId",
        "presetHash",
        "createdAt",
        "isDeleted",
      ],
      {
        item: "$row.chatId",
        parent: "parentMessageId",
        position: ["lastChildId"],
        derive: (row) => ({
          searchText: searchTextOf(JSON.parse(String(row.partsJson)) as MessagePart[]),
          // A reply is only ever written by the device that asked for it.
          ...(row.status === "streaming" && { status: "stopped" }),
        }),
      },
    ),
    {
      table: "message_files",
      key: ["messageId", "hash"],
      item: "(SELECT chatId FROM messages WHERE id = $row.messageId)",
      columns: [],
    },
    {
      table: "message_originals",
      key: ["messageId"],
      item: "$row.chatId",
      columns: [
        "chatId",
        "partsJson",
        "nodeStateJson",
        "fileHashesJson",
        "wasDeleted",
        "createdAt",
      ],
    },
    {
      // Two devices make different ids for the same state, so it goes by what it belongs to.
      table: "node_state",
      key: ["chatId", "messageId", "addonId"],
      item: "$row.chatId",
      columns: ["stateJson", "dataVersion"],
      stamp: ["updatedAt"],
      fill: { id: RANDOM_ID },
    },
    own("chat_notes", ["chatId", "text", "isEnabled", "sortOrder", "createdAt"], {
      item: "$row.chatId",
    }),
    {
      table: "chat_addons",
      key: ["chatId", "addonId"],
      item: "$row.chatId",
      columns: ["isEnabled", "settingsJson"],
      stamp: ["updatedAt"],
    },
    pictures("$row.chatId", "$row.messageId IS NOT NULL", [
      nullWhenGone("characterId", "characters"),
      nullWhenGone("personaId", "personas"),
    ]),
    voices("story"),
  ],
});

export function syncKinds(
  newId: () => string,
  options: { isLocalSynced?: boolean } = {},
): SyncKind[] {
  return [
    {
      kind: "connection",
      conflict: "ask",
      removal: "deleted",
      delete: (id) =>
        [
          "DELETE FROM model_catalog WHERE connectionId = ?",
          "DELETE FROM model_settings WHERE connectionId = ?",
          "DELETE FROM connections WHERE id = ?",
        ].map((sql) => ({ sql, params: [id] })),
      tables: [
        own("connections", ["name", "service", "protocol", "baseUrl", "usesKey", "createdAt"], {
          ...(!options.isLocalSynced && { where: `NOT (${LOCAL_ADDRESS})` }),
        }),
      ],
    },
    {
      // Keys and addon secrets, each sealed by the device layer. Only while the user allows it.
      kind: "secret",
      conflict: "newest",
      removal: "wins",
      tables: [
        {
          table: "synced_secrets",
          key: ["ownerKind", "ownerId", "name"],
          item: "$row.ownerKind || '/' || $row.ownerId || '/' || $row.name",
          columns: ["sealed"],
          stamp: ["updatedAt"],
        },
      ],
    },
    {
      kind: "folder",
      conflict: "ask",
      removal: "deleted",
      tables: [
        own("folders", ["name", "createdAt"], {
          position: ["sortOrder"],
          fill: { sortOrder: "0" },
        }),
      ],
    },
    {
      kind: "preset",
      conflict: "ask",
      removal: "deleted",
      delete: (id) =>
        ["DELETE FROM preset_addons WHERE presetId = ?", "DELETE FROM presets WHERE id = ?"].map(
          (sql) => ({ sql, params: [id] }),
        ),
      tables: [
        own(
          "presets",
          ["name", "presetJson", "contentHash", "userDefaultsJson", "originJson", "createdAt"],
          { where: "$row.isBuiltIn = 0", fill: { isBuiltIn: "0" } },
        ),
      ],
    },
    {
      // Built-in presets come with the app. Only the user's own starting values travel.
      kind: "presetDefaults",
      conflict: "ask",
      removal: "value",
      tables: [
        own("presets", ["userDefaultsJson"], { where: "$row.isBuiltIn = 1", onlyUpdate: true }),
      ],
    },
    {
      kind: "look",
      conflict: "ask",
      removal: "deleted",
      tables: [
        own("themes", ["name", "themeJson", "backgroundHash", "originJson", "createdAt"], {
          where: "$row.isBuiltIn = 0",
          fill: { isBuiltIn: "0" },
        }),
      ],
    },
    {
      kind: "character",
      conflict: "ask",
      removal: "deleted",
      delete: (id) =>
        [
          "DELETE FROM pictures WHERE characterId = ? AND messageId IS NULL",
          "DELETE FROM lorebook_links WHERE characterId = ?",
          "DELETE FROM voices WHERE ownerKind = 'character' AND ownerId = ?",
          "DELETE FROM characters WHERE id = ?",
        ].map((sql) => ({ sql, params: [id] })),
      after: copyToCast("characters", "characterId"),
      tables: [
        own("characters", [
          "name",
          "nickname",
          "cardJson",
          "tagsJson",
          "avatarHash",
          "importHash",
          "originJson",
          "createdAt",
        ]),
        pictures("$row.characterId", "$row.messageId IS NULL AND $row.characterId IS NOT NULL", [
          nullWhenGone("chatId", "chats"),
        ]),
        voices("character"),
      ],
    },
    {
      kind: "persona",
      conflict: "ask",
      removal: "deleted",
      delete: (id) =>
        [
          "DELETE FROM pictures WHERE personaId = ? AND messageId IS NULL",
          "DELETE FROM voices WHERE ownerKind = 'persona' AND ownerId = ?",
          "DELETE FROM personas WHERE id = ?",
        ].map((sql) => ({ sql, params: [id] })),
      after: copyToCast("personas", "personaId", " AND chat_participants.leftAt IS NULL"),
      tables: [
        own("personas", ["name", "nickname", "description", "looks", "avatarHash", "createdAt"]),
        voices("persona"),
        pictures("$row.personaId", "$row.messageId IS NULL AND $row.personaId IS NOT NULL", [
          nullWhenGone("chatId", "chats"),
        ]),
      ],
    },
    {
      kind: "lorebook",
      conflict: "ask",
      removal: "deleted",
      delete: deleteBook,
      tables: [
        own("lorebooks", [
          "name",
          "description",
          "isGlobal",
          "isEnabled",
          "scanDepth",
          "tokenBudget",
          "recursiveScanning",
          "extrasJson",
          "originJson",
          "createdAt",
        ]),
        own(
          "lorebook_entries",
          [
            "lorebookId",
            "name",
            "content",
            "keysJson",
            "isEnabled",
            "rulesJson",
            "priority",
            "sortOrder",
            "extrasJson",
            "createdAt",
          ],
          { item: "$row.lorebookId" },
        ),
      ],
    },
    story(newId),
    {
      // Apart from its story, because it is written in the background: that must never lead to a
      // question about messages. Rows of both devices stay, and an older app leaves them be.
      kind: "memory",
      conflict: "newest",
      removal: "wins",
      tables: [
        own(
          "story_chapters",
          [
            "chatId",
            "firstMessageId",
            "lastMessageId",
            "line",
            "recap",
            "scenesJson",
            "sourceHash",
            "modelId",
            "createdAt",
          ],
          { item: "$row.chatId", links: [dropWhenGone("chatId", "chats")] },
        ),
        own(
          "story_facts",
          [
            "chatId",
            "chapterId",
            "messageId",
            "sortOrder",
            "about",
            "fact",
            "quote",
            "passage",
            "was",
            "findJson",
            "replacesJson",
            "grade",
            "isPinned",
            "isEdited",
            "isDeleted",
            "fromChatId",
            "fromFactId",
            "createdAt",
          ],
          { item: "$row.chatId", links: [dropWhenGone("chatId", "chats")] },
        ),
      ],
    },
    {
      kind: "link",
      conflict: "newest",
      removal: "wins",
      tables: [
        {
          table: "lorebook_links",
          key: ["lorebookId", "chatId", "characterId"],
          item: "$row.lorebookId || '/' || coalesce($row.chatId, '') || '/' || coalesce($row.characterId, '')",
          columns: ["isFromCard", "createdAt"],
          fill: { id: RANDOM_ID },
          links: [
            dropWhenGone("lorebookId", "lorebooks"),
            dropWhenGone("chatId", "chats"),
            dropWhenGone("characterId", "characters"),
          ],
        },
      ],
    },
    {
      kind: "presetAddon",
      conflict: "newest",
      removal: "wins",
      tables: [
        {
          table: "preset_addons",
          key: ["presetId", "addonId"],
          item: "$row.presetId || '/' || $row.addonId",
          columns: ["isEnabled"],
          stamp: ["updatedAt"],
          links: [dropWhenGone("presetId", "presets")],
        },
      ],
    },
    {
      kind: "text",
      conflict: "ask",
      removal: "deleted",
      tables: [own("saved_texts", ["name", "text", "createdAt"])],
    },
    {
      kind: "setting",
      conflict: "ask",
      removal: "value",
      tables: [
        {
          table: "settings",
          key: ["key"],
          item: "$row.key",
          columns: ["valueJson"],
          stamp: ["updatedAt"],
          where: `$row.key NOT IN (${DEVICE_LOOK_SETTINGS.map((key) => `'${key}'`).join(", ")})`,
        },
      ],
    },
    {
      kind: "prompt",
      conflict: "ask",
      removal: "value",
      tables: [
        {
          table: "prompt_overrides",
          key: ["promptKey"],
          item: "$row.promptKey",
          columns: ["text", "basedOnVersion"],
          stamp: ["updatedAt"],
        },
      ],
    },
    {
      kind: "model",
      conflict: "ask",
      removal: "value",
      tables: [
        {
          table: "model_settings",
          key: ["connectionId", "modelId"],
          item: "$row.connectionId || '/' || $row.modelId",
          columns: ["contextWindow", "memoryLimit", "inputPrice", "outputPrice", "generationJson"],
          stamp: ["updatedAt"],
          links: [dropWhenGone("connectionId", "connections")],
        },
      ],
    },
    {
      kind: "addon",
      conflict: "ask",
      removal: "wins",
      delete: (id) =>
        [
          "DELETE FROM addon_requires WHERE addonId = ? AND addonId IN (SELECT id FROM addons WHERE isBundled = 0)",
          "DELETE FROM addons WHERE id = ? AND isBundled = 0",
        ].map((sql) => ({ sql, params: [id] })),
      tables: [
        own(
          "addons",
          ["name", "version", "manifestJson", "packageHash", "originJson", "createdAt"],
          {
            where: "$row.isBundled = 0",
            // An addon from another device waits for approval here, and new code asks again.
            fill: { approvedJson: "'{}'", isEnabled: "0", isBundled: "0" },
            derive: (row, before): Record<string, string | number> =>
              before && before.packageHash !== row.packageHash
                ? { approvedJson: "{}", isEnabled: 0 }
                : {},
          },
        ),
        {
          table: "addon_requires",
          key: ["addonId", "requiredId"],
          item: "$row.addonId",
          columns: ["versionRange", "isOptional"],
          where: "(SELECT isBundled FROM addons WHERE id = $row.addonId) = 0",
        },
      ],
    },
    {
      kind: "addonValue",
      conflict: "ask",
      removal: "wins",
      after: eraseAddonData,
      tables: [
        {
          table: "addon_storage",
          key: ["addonId", "scope", "key"],
          item: "$row.addonId || '/' || $row.key",
          columns: ["valueJson", "dataVersion"],
          stamp: ["updatedAt"],
          // Server addresses and what was spent belong to the device.
          where: "$row.scope = 'kv' AND $row.key NOT IN ('$servers', '$spent')",
        },
      ],
    },
    {
      kind: "usage",
      conflict: "never",
      removal: "value",
      tables: [
        {
          table: "usage_log",
          key: ["id"],
          item: "$row.id",
          columns: [
            "purpose",
            "chatId",
            "messageId",
            "addonId",
            "connectionName",
            "modelId",
            "outcome",
            "inputTokens",
            "outputTokens",
            "cacheReadTokens",
            "cacheWriteTokens",
            "amount",
            "unit",
            "costUsd",
            "costSource",
            "createdAt",
          ],
        },
      ],
    },
  ];
}
