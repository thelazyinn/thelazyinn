// Version 1 of the database, from .lazyinn-dev/docs/database-schema.sql. Times are Unix
// milliseconds, booleans are 0 or 1, ids are UUIDv7 text. secure_delete is set per connection.
export const SCHEMA_V1: readonly string[] = [
  `CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  valueJson TEXT NOT NULL CHECK (json_valid(valueJson)),
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE device_settings (
  key TEXT PRIMARY KEY,
  valueJson TEXT NOT NULL CHECK (json_valid(valueJson)),
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE files (
  hash TEXT PRIMARY KEY,
  mimeType TEXT NOT NULL,
  byteSize INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  createdAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT,
  cardJson TEXT NOT NULL CHECK (json_valid(cardJson)),
  tagsJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tagsJson)),
  avatarHash TEXT REFERENCES files(hash),
  importHash TEXT,
  originJson TEXT CHECK (originJson IS NULL OR json_valid(originJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX characters_importHash ON characters(importHash)`,
  `CREATE TABLE personas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT,
  description TEXT NOT NULL DEFAULT '',
  avatarHash TEXT REFERENCES files(hash),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  presetJson TEXT NOT NULL CHECK (json_valid(presetJson)),
  contentHash TEXT NOT NULL,
  userDefaultsJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(userDefaultsJson)),
  isBuiltIn INTEGER NOT NULL DEFAULT 0 CHECK (isBuiltIn IN (0, 1)),
  originJson TEXT CHECK (originJson IS NULL OR json_valid(originJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE prompt_overrides (
  promptKey TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  basedOnVersion INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  themeJson TEXT NOT NULL CHECK (json_valid(themeJson)),
  backgroundHash TEXT REFERENCES files(hash),
  isBuiltIn INTEGER NOT NULL DEFAULT 0 CHECK (isBuiltIn IN (0, 1)),
  originJson TEXT CHECK (originJson IS NULL OR json_valid(originJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE saved_texts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  baseUrl TEXT NOT NULL,
  usesKey INTEGER NOT NULL DEFAULT 1 CHECK (usesKey IN (0, 1)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE model_catalog (
  connectionId TEXT NOT NULL REFERENCES connections(id),
  modelId TEXT NOT NULL,
  infoJson TEXT NOT NULL CHECK (json_valid(infoJson)),
  fetchedAt INTEGER NOT NULL,
  PRIMARY KEY (connectionId, modelId)
) STRICT`,
  `CREATE TABLE model_settings (
  connectionId TEXT NOT NULL REFERENCES connections(id),
  modelId TEXT NOT NULL,
  contextWindow INTEGER,
  memoryLimit INTEGER,
  inputPrice REAL,
  outputPrice REAL,
  generationJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(generationJson)),
  sizeCorrection REAL NOT NULL DEFAULT 1.0,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (connectionId, modelId)
) STRICT`,
  `CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sortOrder INTEGER NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  titleSource TEXT NOT NULL DEFAULT 'auto' CHECK (titleSource IN ('auto', 'user')),
  folderId TEXT REFERENCES folders(id),
  pinnedAt INTEGER,
  archivedAt INTEGER,
  currentLeafId TEXT,
  lastRootId TEXT,
  activeParticipantId TEXT,
  presetId TEXT REFERENCES presets(id),
  presetValuesJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(presetValuesJson)),
  connectionId TEXT REFERENCES connections(id),
  modelId TEXT,
  generationJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(generationJson)),
  memoryLimit INTEGER,
  autoMoveStart INTEGER NOT NULL DEFAULT 0 CHECK (autoMoveStart IN (0, 1)),
  lastActivityAt INTEGER NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  CHECK ((connectionId IS NULL) = (modelId IS NULL))
) STRICT`,
  `CREATE INDEX chats_list ON chats(lastActivityAt DESC) WHERE archivedAt IS NULL`,
  `CREATE INDEX chats_folder ON chats(folderId)`,
  `CREATE TABLE chat_participants (
  id TEXT PRIMARY KEY,
  chatId TEXT NOT NULL REFERENCES chats(id),
  kind TEXT NOT NULL CHECK (kind IN ('human', 'ai')),
  role TEXT NOT NULL CHECK (role IN ('player', 'npc', 'gm')),
  characterId TEXT REFERENCES characters(id),
  personaId TEXT REFERENCES personas(id),
  name TEXT NOT NULL,
  avatarHash TEXT REFERENCES files(hash),
  turnOrder INTEGER NOT NULL,
  isMuted INTEGER NOT NULL DEFAULT 0 CHECK (isMuted IN (0, 1)),
  connectionId TEXT REFERENCES connections(id),
  modelId TEXT,
  generationJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(generationJson)),
  leftAt INTEGER,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE (chatId, id),
  CHECK (characterId IS NULL OR personaId IS NULL),
  CHECK ((connectionId IS NULL) = (modelId IS NULL))
) STRICT`,
  `CREATE INDEX participants_character ON chat_participants(characterId)`,
  `CREATE INDEX participants_persona ON chat_participants(personaId)`,
  `CREATE TABLE messages (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  chatId TEXT NOT NULL REFERENCES chats(id),
  parentMessageId TEXT,
  lastChildId TEXT,
  participantId TEXT,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  status TEXT NOT NULL CHECK (status IN ('streaming', 'complete', 'stopped', 'failed')),
  partsJson TEXT NOT NULL CHECK (json_valid(partsJson)),
  searchText TEXT NOT NULL DEFAULT '',
  errorJson TEXT CHECK (errorJson IS NULL OR json_valid(errorJson)),
  contextStartId TEXT,
  connectionId TEXT,
  modelId TEXT,
  presetId TEXT,
  presetHash TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  isDeleted INTEGER NOT NULL DEFAULT 0 CHECK (isDeleted IN (0, 1)),
  UNIQUE (chatId, id),
  FOREIGN KEY (chatId, parentMessageId) REFERENCES messages(chatId, id),
  FOREIGN KEY (chatId, participantId) REFERENCES chat_participants(chatId, id)
) STRICT`,
  `CREATE INDEX messages_children ON messages(chatId, parentMessageId)`,
  `CREATE UNIQUE INDEX messages_one_streaming ON messages(chatId) WHERE status = 'streaming'`,
  `CREATE TABLE message_files (
  messageId TEXT NOT NULL REFERENCES messages(id),
  hash TEXT NOT NULL REFERENCES files(hash),
  PRIMARY KEY (messageId, hash)
) STRICT, WITHOUT ROWID`,
  `CREATE INDEX message_files_hash ON message_files(hash)`,
  `CREATE VIRTUAL TABLE message_search USING fts5(
  searchText, content='messages', content_rowid='seq', tokenize='trigram'
)`,
  `INSERT INTO message_search(message_search, rank) VALUES ('secure-delete', 1)`,
  `CREATE TRIGGER messages_search_insert AFTER INSERT ON messages BEGIN
  INSERT INTO message_search(rowid, searchText) VALUES (new.seq, new.searchText);
END`,
  `CREATE TRIGGER messages_search_delete AFTER DELETE ON messages BEGIN
  INSERT INTO message_search(message_search, rowid, searchText) VALUES ('delete', old.seq, old.searchText);
END`,
  `CREATE TRIGGER messages_search_update AFTER UPDATE OF searchText ON messages
WHEN old.searchText <> new.searchText BEGIN
  INSERT INTO message_search(message_search, rowid, searchText) VALUES ('delete', old.seq, old.searchText);
  INSERT INTO message_search(rowid, searchText) VALUES (new.seq, new.searchText);
END`,
  `CREATE TABLE node_state (
  id TEXT PRIMARY KEY,
  chatId TEXT NOT NULL REFERENCES chats(id),
  messageId TEXT,
  addonId TEXT NOT NULL,
  stateJson TEXT CHECK (stateJson IS NULL OR json_valid(stateJson)),
  dataVersion INTEGER NOT NULL DEFAULT 1,
  updatedAt INTEGER NOT NULL,
  FOREIGN KEY (chatId, messageId) REFERENCES messages(chatId, id)
) STRICT`,
  `CREATE UNIQUE INDEX node_state_message ON node_state(messageId, addonId) WHERE messageId IS NOT NULL`,
  `CREATE UNIQUE INDEX node_state_start ON node_state(chatId, addonId) WHERE messageId IS NULL`,
  `CREATE INDEX node_state_chat ON node_state(chatId, messageId)`,
  `CREATE TABLE chat_notes (
  id TEXT PRIMARY KEY,
  chatId TEXT NOT NULL REFERENCES chats(id),
  text TEXT NOT NULL,
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  sortOrder INTEGER NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX chat_notes_chat ON chat_notes(chatId)`,
  `CREATE TABLE drafts (
  chatId TEXT PRIMARY KEY REFERENCES chats(id),
  text TEXT NOT NULL DEFAULT '',
  fileHashesJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fileHashesJson)),
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE sent_prompts (
  chatId TEXT PRIMARY KEY REFERENCES chats(id),
  messageId TEXT NOT NULL,
  promptJson TEXT NOT NULL CHECK (json_valid(promptJson)),
  createdAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE lorebooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  isGlobal INTEGER NOT NULL DEFAULT 0 CHECK (isGlobal IN (0, 1)),
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  scanDepth INTEGER,
  tokenBudget INTEGER,
  recursiveScanning INTEGER NOT NULL DEFAULT 0 CHECK (recursiveScanning IN (0, 1)),
  extrasJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extrasJson)),
  originJson TEXT CHECK (originJson IS NULL OR json_valid(originJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE TABLE lorebook_links (
  id TEXT PRIMARY KEY,
  lorebookId TEXT NOT NULL REFERENCES lorebooks(id),
  chatId TEXT REFERENCES chats(id),
  characterId TEXT REFERENCES characters(id),
  isFromCard INTEGER NOT NULL DEFAULT 0 CHECK (isFromCard IN (0, 1)),
  createdAt INTEGER NOT NULL,
  CHECK ((chatId IS NULL) <> (characterId IS NULL))
) STRICT`,
  `CREATE UNIQUE INDEX lorebook_links_chat ON lorebook_links(chatId, lorebookId) WHERE chatId IS NOT NULL`,
  `CREATE UNIQUE INDEX lorebook_links_character ON lorebook_links(characterId, lorebookId) WHERE characterId IS NOT NULL`,
  `CREATE INDEX lorebook_links_book ON lorebook_links(lorebookId)`,
  `CREATE TABLE lorebook_entries (
  id TEXT PRIMARY KEY,
  lorebookId TEXT NOT NULL REFERENCES lorebooks(id),
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  keysJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keysJson)),
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  rulesJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(rulesJson)),
  priority INTEGER NOT NULL DEFAULT 0,
  sortOrder INTEGER NOT NULL,
  extrasJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extrasJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX lorebook_entries_book ON lorebook_entries(lorebookId)`,
  `CREATE TABLE addons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifestJson TEXT NOT NULL CHECK (json_valid(manifestJson)),
  approvedJson TEXT NOT NULL CHECK (json_valid(approvedJson)),
  packageHash TEXT REFERENCES files(hash),
  pendingPackageHash TEXT REFERENCES files(hash),
  isBundled INTEGER NOT NULL DEFAULT 0 CHECK (isBundled IN (0, 1)),
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  originJson TEXT CHECK (originJson IS NULL OR json_valid(originJson)),
  lastErrorJson TEXT CHECK (lastErrorJson IS NULL OR json_valid(lastErrorJson)),
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  CHECK (isBundled = 1 OR packageHash IS NOT NULL)
) STRICT`,
  `CREATE TABLE addon_storage (
  addonId TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('kv', 'local')),
  key TEXT NOT NULL,
  valueJson TEXT NOT NULL CHECK (json_valid(valueJson)),
  dataVersion INTEGER NOT NULL DEFAULT 1,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (addonId, scope, key)
) STRICT`,
  `CREATE TABLE usage_log (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('reply', 'continue', 'title', 'speaker', 'writeAsMe', 'addon', 'test')),
  chatId TEXT,
  messageId TEXT,
  addonId TEXT,
  connectionName TEXT NOT NULL,
  modelId TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('complete', 'stopped', 'failed')),
  inputTokens INTEGER,
  outputTokens INTEGER,
  cacheReadTokens INTEGER,
  cacheWriteTokens INTEGER,
  costUsd REAL,
  costSource TEXT NOT NULL CHECK (costSource IN ('provider', 'estimate', 'unknown')),
  createdAt INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX usage_log_time ON usage_log(createdAt)`,
  `CREATE INDEX usage_log_chat ON usage_log(chatId)`,
  `CREATE INDEX usage_log_message ON usage_log(messageId)`,
];

/** Statements that migrate a version 1 database to version 2 without losing data. */
export const MIGRATION_V1_TO_V2: readonly string[] = [
  `CREATE TABLE message_originals (
  messageId TEXT PRIMARY KEY REFERENCES messages(id),
  chatId TEXT NOT NULL REFERENCES chats(id),
  partsJson TEXT NOT NULL CHECK (json_valid(partsJson)),
  nodeStateJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(nodeStateJson)),
  sentPromptJson TEXT CHECK (sentPromptJson IS NULL OR json_valid(sentPromptJson)),
  fileHashesJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fileHashesJson)),
  wasDeleted INTEGER NOT NULL DEFAULT 0 CHECK (wasDeleted IN (0, 1)),
  createdAt INTEGER NOT NULL
) STRICT`,
  `CREATE INDEX message_originals_chat ON message_originals(chatId)`,
  `CREATE TABLE chat_addons (
  chatId TEXT NOT NULL REFERENCES chats(id),
  addonId TEXT NOT NULL,
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  settingsJson TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settingsJson)),
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (chatId, addonId)
) STRICT`,
  `CREATE INDEX chat_addons_addon ON chat_addons(addonId)`,
  `CREATE TABLE preset_addons (
  presetId TEXT NOT NULL REFERENCES presets(id),
  addonId TEXT NOT NULL,
  isEnabled INTEGER NOT NULL DEFAULT 1 CHECK (isEnabled IN (0, 1)),
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (presetId, addonId)
) STRICT`,
  `CREATE TABLE addon_windows (
  addonId TEXT NOT NULL,
  windowId TEXT NOT NULL,
  chatId TEXT NOT NULL DEFAULT '',
  x REAL,
  y REAL,
  width REAL,
  height REAL,
  isOpen INTEGER NOT NULL DEFAULT 0 CHECK (isOpen IN (0, 1)),
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (addonId, windowId, chatId)
) STRICT`,
  `CREATE TABLE addon_requires (
  addonId TEXT NOT NULL REFERENCES addons(id),
  requiredId TEXT NOT NULL,
  versionRange TEXT NOT NULL,
  isOptional INTEGER NOT NULL DEFAULT 0 CHECK (isOptional IN (0, 1)),
  PRIMARY KEY (addonId, requiredId)
) STRICT`,
  `CREATE INDEX addon_requires_required ON addon_requires(requiredId)`,
  `CREATE TABLE addon_files (
  addonId TEXT NOT NULL,
  hash TEXT NOT NULL REFERENCES files(hash),
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (addonId, hash)
) STRICT`,
  `CREATE INDEX addon_files_hash ON addon_files(hash)`,
  `ALTER TABLE chats ADD COLUMN takeoverAddonId TEXT`,
  `ALTER TABLE addons ADD COLUMN allowAutoOpen INTEGER NOT NULL DEFAULT 1 CHECK (allowAutoOpen IN (0, 1))`,
  `UPDATE addons SET isEnabled = 0 WHERE isBundled = 0`,
];

export const SCHEMA_V2: readonly string[] = [...SCHEMA_V1, ...MIGRATION_V1_TO_V2.slice(0, -1)];

/** Version 3 keeps how a remembered addon window was opened, so it comes back the same. */
export const MIGRATION_V2_TO_V3: readonly string[] = [
  `ALTER TABLE addon_windows ADD COLUMN optionsJson TEXT CHECK (optionsJson IS NULL OR json_valid(optionsJson))`,
];

export const SCHEMA_V3: readonly string[] = [...SCHEMA_V2, ...MIGRATION_V2_TO_V3];

/** Version 4 adds pictures the app makes, a persona's looks and the per-story picture switch. */
export const MIGRATION_V3_TO_V4: readonly string[] = [
  `ALTER TABLE personas ADD COLUMN looks TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE chats ADD COLUMN aiPictures INTEGER NOT NULL DEFAULT 0 CHECK (aiPictures IN (0, 1))`,
  `CREATE TABLE pictures (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL REFERENCES files(hash),
  chatId TEXT REFERENCES chats(id),
  messageId TEXT,
  characterId TEXT REFERENCES characters(id),
  personaId TEXT REFERENCES personas(id),
  kind TEXT NOT NULL CHECK (kind IN ('moment', 'portrait')),
  madeBy TEXT NOT NULL CHECK (madeBy IN ('user', 'ai')),
  requestJson TEXT NOT NULL CHECK (json_valid(requestJson)),
  writerId TEXT NOT NULL,
  painterId TEXT NOT NULL,
  modelId TEXT,
  width INTEGER,
  height INTEGER,
  createdAt INTEGER NOT NULL,
  FOREIGN KEY (chatId, messageId) REFERENCES messages(chatId, id),
  CHECK (messageId IS NULL OR chatId IS NOT NULL),
  CHECK ((kind = 'moment') = (messageId IS NOT NULL)),
  CHECK (kind = 'moment' OR (characterId IS NULL) <> (personaId IS NULL))
) STRICT`,
  `CREATE INDEX pictures_message ON pictures(messageId)`,
  `CREATE INDEX pictures_chat ON pictures(chatId)`,
  `CREATE INDEX pictures_character ON pictures(characterId)`,
  `CREATE INDEX pictures_persona ON pictures(personaId)`,
  `CREATE TABLE usage_log_new (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('reply', 'continue', 'title', 'speaker', 'writeAsMe', 'addon', 'test', 'picture', 'pictureWriter')),
  chatId TEXT,
  messageId TEXT,
  addonId TEXT,
  connectionName TEXT NOT NULL,
  modelId TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('complete', 'stopped', 'failed')),
  inputTokens INTEGER,
  outputTokens INTEGER,
  cacheReadTokens INTEGER,
  cacheWriteTokens INTEGER,
  costUsd REAL,
  costSource TEXT NOT NULL CHECK (costSource IN ('provider', 'estimate', 'unknown')),
  createdAt INTEGER NOT NULL
) STRICT`,
  `INSERT INTO usage_log_new (id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt)
   SELECT id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt FROM usage_log`,
  `DROP TABLE usage_log`,
  `ALTER TABLE usage_log_new RENAME TO usage_log`,
  `CREATE INDEX usage_log_time ON usage_log(createdAt)`,
  `CREATE INDEX usage_log_chat ON usage_log(chatId)`,
  `CREATE INDEX usage_log_message ON usage_log(messageId)`,
];

export const SCHEMA_V4: readonly string[] = [...SCHEMA_V3, ...MIGRATION_V3_TO_V4];

/**
 * Version 5 orders swipes by when they were made, not by a number each device counts for itself,
 * so messages made in the same moment are moved apart in the order they were written.
 */
export const MIGRATION_V4_TO_V5: readonly string[] = [
  `UPDATE messages SET createdAt = createdAt + n.n FROM (
  SELECT seq AS s, row_number() OVER (PARTITION BY chatId, parentMessageId, createdAt ORDER BY seq) - 1 AS n
  FROM messages
) n WHERE n.s = messages.seq AND n.n > 0`,
];

/** The same tables as version 4: only the data moved. */
export const SCHEMA_V5: readonly string[] = SCHEMA_V4;

/**
 * Version 6 adds the keys and secrets that travel between devices when the user turns that on.
 * Each is sealed on the device that holds it; this table never holds one in the clear.
 */
export const MIGRATION_V5_TO_V6: readonly string[] = [
  `CREATE TABLE synced_secrets (
  ownerKind TEXT NOT NULL CHECK (ownerKind IN ('connection', 'addon')),
  ownerId TEXT NOT NULL,
  name TEXT NOT NULL,
  sealed TEXT NOT NULL,
  updatedAt INTEGER NOT NULL,
  appliedAt INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ownerKind, ownerId, name)
) STRICT`,
];

export const SCHEMA_V6: readonly string[] = [...SCHEMA_V5, ...MIGRATION_V5_TO_V6];

/**
 * Version 7 names the service behind each connection, and counts what isn't measured in tokens.
 * The purposes are no longer listed here: a device on an older version would refuse a new one,
 * while an unknown column makes sync keep the row until that device is updated.
 */
export const MIGRATION_V6_TO_V7: readonly string[] = [
  `ALTER TABLE connections ADD COLUMN service TEXT NOT NULL DEFAULT ''`,
  `CREATE TABLE usage_log_new (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  chatId TEXT,
  messageId TEXT,
  addonId TEXT,
  connectionName TEXT NOT NULL,
  modelId TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('complete', 'stopped', 'failed')),
  inputTokens INTEGER,
  outputTokens INTEGER,
  cacheReadTokens INTEGER,
  cacheWriteTokens INTEGER,
  amount REAL,
  unit TEXT CHECK (unit IS NULL OR unit IN ('characters', 'seconds')),
  costUsd REAL,
  costSource TEXT NOT NULL CHECK (costSource IN ('provider', 'estimate', 'unknown')),
  createdAt INTEGER NOT NULL
) STRICT`,
  `INSERT INTO usage_log_new (id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt)
   SELECT id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt FROM usage_log`,
  `DROP TABLE usage_log`,
  `ALTER TABLE usage_log_new RENAME TO usage_log`,
  `CREATE INDEX usage_log_time ON usage_log(createdAt)`,
  `CREATE INDEX usage_log_chat ON usage_log(chatId)`,
  `CREATE INDEX usage_log_message ON usage_log(messageId)`,
  // Voices belong to a model, so each owner can have one for every model that was used.
  `CREATE TABLE voices (
  ownerKind TEXT NOT NULL CHECK (ownerKind IN ('story', 'character', 'persona')),
  ownerId TEXT NOT NULL,
  voiceSet TEXT NOT NULL,
  voice TEXT NOT NULL,
  -- Picked by the app for a performed reading, so nobody has to choose one first.
  isGuess INTEGER NOT NULL DEFAULT 0 CHECK (isGuess IN (0, 1)),
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (ownerKind, ownerId, voiceSet)
) STRICT`,
];

export const SCHEMA_V7: readonly string[] = [...SCHEMA_V6, ...MIGRATION_V6_TO_V7];

/** Version 8 keeps what a small model said about each card and persona. It never syncs. */
export const MIGRATION_V7_TO_V8: readonly string[] = [
  `CREATE TABLE card_checks (
  ownerId TEXT PRIMARY KEY,
  textHash TEXT NOT NULL,
  isNsfw INTEGER NOT NULL CHECK (isNsfw IN (0, 1)),
  ages TEXT NOT NULL CHECK (ages IN ('adults', 'unclear', 'under18')),
  checkedAt INTEGER NOT NULL
) STRICT`,
];

export const SCHEMA_V8: readonly string[] = [...SCHEMA_V7, ...MIGRATION_V7_TO_V8];

/** Version 9 keeps the color someone gave a character in a group. Empty means the app chooses. */
export const MIGRATION_V8_TO_V9: readonly string[] = [
  "ALTER TABLE chat_participants ADD COLUMN color TEXT",
];

export const SCHEMA_V9: readonly string[] = [...SCHEMA_V8, ...MIGRATION_V8_TO_V9];

/** Version 10 keeps what the AI remembers of a story: chapters of it, and facts from them. */
export const MIGRATION_V9_TO_V10: readonly string[] = [
  `CREATE TABLE story_chapters (
  id TEXT PRIMARY KEY,
  chatId TEXT NOT NULL REFERENCES chats(id),
  firstMessageId TEXT NOT NULL,
  lastMessageId TEXT NOT NULL,
  line TEXT NOT NULL,
  recap TEXT NOT NULL,
  scenesJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(scenesJson)),
  sourceHash TEXT NOT NULL,
  modelId TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  "CREATE INDEX story_chapters_chat ON story_chapters(chatId)",
  `CREATE TABLE story_facts (
  id TEXT PRIMARY KEY,
  chatId TEXT NOT NULL REFERENCES chats(id),
  chapterId TEXT,
  messageId TEXT,
  sortOrder INTEGER NOT NULL DEFAULT 0,
  about TEXT NOT NULL DEFAULT '',
  fact TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  passage TEXT NOT NULL DEFAULT '',
  was TEXT NOT NULL DEFAULT '',
  findJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(findJson)),
  replacesJson TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(replacesJson)),
  grade INTEGER NOT NULL DEFAULT 2 CHECK (grade IN (1, 2, 3)),
  isPinned INTEGER NOT NULL DEFAULT 0 CHECK (isPinned IN (0, 1)),
  isEdited INTEGER NOT NULL DEFAULT 0 CHECK (isEdited IN (0, 1)),
  isDeleted INTEGER NOT NULL DEFAULT 0 CHECK (isDeleted IN (0, 1)),
  fromChatId TEXT,
  fromFactId TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
) STRICT`,
  "CREATE INDEX story_facts_chat ON story_facts(chatId)",
];

export const SCHEMA_V10: readonly string[] = [...SCHEMA_V9, ...MIGRATION_V9_TO_V10];
