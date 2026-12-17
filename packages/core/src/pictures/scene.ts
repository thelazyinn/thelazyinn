import { cardLooks } from "../cards/card.js";
import type { Store } from "../db/store.js";
import { EngineError } from "../engine/errors.js";
import { loadStory, sdkMessages } from "../engine/prompt.js";
import type { Settings } from "../engine/settings.js";
import type { Scene, ScenePerson } from "./types.js";

export type DraftInput = {
  purpose: "moment" | "portrait";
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
): Promise<Scene> {
  const base = {
    purpose: input.purpose,
    memory: null,
    style: settings.pictureStyle,
    size: settings.pictureSize,
    wish: input.wish?.trim() || null,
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
  const names = new Map(story.cast.map((member) => [member.id, member.name]));
  const notes = await store.all<{ text: string }>(
    "SELECT text FROM chat_notes WHERE chatId = ? AND isEnabled = 1 ORDER BY sortOrder, createdAt",
    [story.chat.id],
  );
  return {
    ...base,
    chatId: story.chat.id,
    messageId: input.messageId,
    people,
    messages: sdkMessages(story).map((message) => ({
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
