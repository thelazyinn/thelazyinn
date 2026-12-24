import { cardLooks } from "../cards/card.js";
import type { Store } from "../db/store.js";
import { EngineError } from "../engine/errors.js";
import { loadStory, type Story, sdkMessages } from "../engine/prompt.js";
import type { Settings } from "../engine/settings.js";
import type { Scene, ScenePerson, SceneSheet } from "./types.js";

export type DraftInput = {
  purpose: Scene["purpose"];
  chatId?: string;
  messageId?: string;
  characterId?: string;
  personaId?: string;
  wish?: string;
};

const asText = (value: unknown): string => (typeof value === "string" ? value : "");

async function characterPerson(
  store: Store,
  characterId: string,
  id: string,
  fallbackName?: string,
): Promise<ScenePerson | undefined> {
  const row = await store.one<{ name: string; cardJson: string; avatarHash: string | null }>(
    "SELECT name, cardJson, avatarHash FROM characters WHERE id = ?",
    [characterId],
  );
  if (!row)
    return fallbackName === undefined
      ? undefined
      : {
          id,
          kind: "character",
          name: fallbackName,
          isUser: false,
          description: "",
          looks: "",
          picture: null,
        };
  const data = (JSON.parse(row.cardJson) as { data: Record<string, unknown> }).data;
  return {
    id,
    kind: "character",
    name: row.name,
    isUser: false,
    description: asText(data.description),
    looks: cardLooks(data),
    picture: row.avatarHash,
  };
}

async function personaPerson(
  store: Store,
  personaId: string,
  id: string,
): Promise<ScenePerson | undefined> {
  const row = await store.one<{
    name: string;
    description: string;
    looks: string;
    avatarHash: string | null;
  }>("SELECT name, description, looks, avatarHash FROM personas WHERE id = ?", [personaId]);
  if (!row) return undefined;
  return {
    id,
    kind: "persona",
    name: row.name,
    isUser: true,
    description: row.description,
    looks: row.looks,
    picture: row.avatarHash,
  };
}

/** What the picture writer gets to see, read from the database. */
export async function buildScene(
  store: Store,
  input: DraftInput,
  settings: Settings,
  painter: Scene["painter"],
): Promise<Scene> {
  const base = {
    purpose: input.purpose,
    memory: null,
    style: settings.pictureStyle,
    size: settings.pictureSize,
    wish: input.wish?.trim() || null,
    earlier: null,
    painter,
  };
  if (input.purpose === "portrait") {
    if ((input.characterId === undefined) === (input.personaId === undefined)) {
      throw new EngineError("INVALID", "Choose a character or a persona");
    }
    const person = input.characterId
      ? await characterPerson(store, input.characterId, `character:${input.characterId}`)
      : await personaPerson(store, input.personaId as string, `persona:${input.personaId}`);
    if (!person) throw new EngineError("NOT_FOUND", "The character or persona doesn't exist");
    return { ...base, chatId: null, messageId: null, people: [person], messages: [], notes: [] };
  }
  if (!input.chatId || !input.messageId) {
    throw new EngineError("INVALID", "A moment needs a story and a message");
  }
  const story = await loadStory(store, input.chatId, input.messageId);
  if (story.messages.at(-1)?.id !== input.messageId) {
    throw new EngineError("INVALID", "That message isn't part of the story as it is now");
  }
  const isBackdrop = input.purpose === "backdrop";
  const present = story.cast.filter((member) => member.leftAt === null);
  const people: ScenePerson[] = [];
  for (const member of present.filter((m) => m.kind === "ai" && m.characterId)) {
    const person = await characterPerson(
      store,
      member.characterId as string,
      member.id,
      member.name,
    );
    if (person) people.push(person);
  }
  const human = present.find((member) => member.id === story.chat.activeParticipantId);
  if (human) {
    const persona = human.personaId
      ? await personaPerson(store, human.personaId, human.id)
      : undefined;
    people.push(
      persona ?? {
        id: human.id,
        kind: "persona",
        name: human.name,
        isUser: true,
        description: "",
        looks: "",
        picture: human.avatarHash,
      },
    );
  }
  const messages = sdkMessages(story);
  const target = messages.at(-1);
  const said = new Set(target?.text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const isNamed = ({ name }: ScenePerson) =>
    said.has(/[\p{L}\p{N}]+/u.exec(name.toLowerCase())?.[0] ?? "");
  // A model takes only so many portraits. Those who speak or are named here come first, the user last.
  const weight = (person: ScenePerson) =>
    (person.isUser ? 4 : 0) +
    (person.id === target?.senderParticipantId ? 0 : isNamed(person) ? 1 : 2);
  people.sort((a, b) => weight(a) - weight(b));
  const names = new Map(story.cast.map((member) => [member.id, member.name]));
  const notes = await store.all<{ text: string }>(
    "SELECT text FROM chat_notes WHERE chatId = ? AND isEnabled = 1 ORDER BY sortOrder, createdAt",
    [story.chat.id],
  );
  return {
    ...base,
    chatId: story.chat.id,
    messageId: input.messageId,
    people: isBackdrop ? [] : people,
    earlier: await earlierSheet(store, story, input.messageId, isBackdrop),
    messages: messages.map((message) => ({
      id: message.id,
      speaker:
        names.get(message.senderParticipantId ?? "") ??
        (message.role === "user" ? (human?.name ?? "You") : "Narrator"),
      role: message.role,
      text: message.text,
    })),
    notes: notes.map((note) => note.text),
  };
}

/** The sheet of the nearest picture of the same sort before this message, on the same branch. */
async function earlierSheet(
  store: Store,
  story: Story,
  messageId: string,
  isBackdrop: boolean,
): Promise<Scene["earlier"]> {
  const path = story.tree
    .pathTo(messageId)
    .filter((row) => !row.isDeleted)
    .map((row) => row.id);
  const row = await store.one<{ messageId: string; sheet: string }>(
    `SELECT p.messageId, json_extract(p.requestJson, '$.sheet') AS sheet
     FROM pictures p JOIN json_each(?) at ON at.value = p.messageId
     WHERE p.kind = 'moment' AND json_extract(p.requestJson, '$.sheet') IS NOT NULL
       AND (json_extract(p.requestJson, '$.isBackdrop') IS NOT NULL) = ?
     ORDER BY at.key DESC, p.createdAt DESC, p.id DESC LIMIT 1`,
    [JSON.stringify(path.slice(0, -1)), isBackdrop ? 1 : 0],
  );
  if (!row) return null;
  return {
    sheet: JSON.parse(row.sheet) as SceneSheet,
    messagesAgo: path.length - 1 - path.indexOf(row.messageId),
  };
}

/** Every picture that shows someone in this scene or this portrait. Only these may be references. */
export async function portraitHashes(
  store: Store,
  input: { chatId?: string | null; characterId?: string | null; personaId?: string | null },
): Promise<Set<string>> {
  const members = input.chatId
    ? await store.all<{ characterId: string | null; personaId: string | null }>(
        "SELECT characterId, personaId FROM chat_participants WHERE chatId = ? AND leftAt IS NULL",
        [input.chatId],
      )
    : [];
  const characters = JSON.stringify([
    ...members.flatMap((m) => m.characterId ?? []),
    ...(input.characterId ? [input.characterId] : []),
  ]);
  const personas = JSON.stringify([
    ...members.flatMap((m) => m.personaId ?? []),
    ...(input.personaId ? [input.personaId] : []),
  ]);
  const rows = await store.all<{ hash: string }>(
    `SELECT avatarHash AS hash FROM characters WHERE avatarHash IS NOT NULL AND id IN (SELECT value FROM json_each(?1))
     UNION SELECT avatarHash FROM personas WHERE avatarHash IS NOT NULL AND id IN (SELECT value FROM json_each(?2))
     UNION SELECT avatarHash FROM chat_participants
       WHERE avatarHash IS NOT NULL AND chatId = ?3 AND leftAt IS NULL
     UNION SELECT hash FROM pictures WHERE kind = 'portrait'
       AND (characterId IN (SELECT value FROM json_each(?1)) OR personaId IN (SELECT value FROM json_each(?2)))`,
    [characters, personas, input.chatId ?? ""],
  );
  return new Set(rows.map((row) => row.hash));
}
