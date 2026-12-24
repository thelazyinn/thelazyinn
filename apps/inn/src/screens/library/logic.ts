import {
  type Character,
  type CharacterDraft,
  type CharacterFields,
  hasMatureTag,
} from "@thelazyinn/core";

export const copyName = (name: string): string => `${name} (copy)`;

const words = (text: string): string[] => text.toLowerCase().split(/\s+/).filter(Boolean);

/** True when every word typed appears in the text, ignoring case. */
export const matchesQuery = (query: string, ...texts: readonly string[]): boolean => {
  const haystack = texts.join("\n").toLowerCase();
  return words(query).every((word) => haystack.includes(word));
};

type Card = { name: string; tags: readonly string[]; summary: string; isNsfw?: boolean };

/** `isNsfw` is what the app's own check says. A card in Discover only has its tags. */
export const isMatureCard = (card: { tags: readonly string[]; isNsfw?: boolean }): boolean =>
  card.isNsfw === true || hasMatureTag(card.tags);

export function filterCharacters<T extends Card>(
  list: readonly T[],
  { query, tag, isNsfw = null }: { query: string; tag: string | null; isNsfw?: boolean | null },
): T[] {
  return list.filter(
    (card) =>
      (isNsfw === null || isMatureCard(card) === isNsfw) &&
      (tag === null || card.tags.includes(tag)) &&
      matchesQuery(query, card.name, card.tags.join(" "), card.summary),
  );
}

/** Every tag in use, commonest first. NSFW ones have a filter of their own. */
export function tagsOf(list: readonly { tags: readonly string[] }[]): string[] {
  const counts = new Map<string, number>();
  for (const tag of list.flatMap((card) => card.tags)) {
    if (!hasMatureTag([tag])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}

export const MAX_LOOKS = 2000;

/** The editor's form. `picture` is undefined while the saved one stays, null once removed. */
export type CharacterForm = CharacterFields & { picture: Blob | null | undefined };

export const emptyCharacter = (): CharacterForm => ({
  name: "",
  nickname: "",
  description: "",
  looks: "",
  personality: "",
  scenario: "",
  greetings: [""],
  exampleDialogue: "",
  systemPrompt: "",
  postHistoryInstructions: "",
  creatorNotes: "",
  tags: [],
  picture: undefined,
});

export function draftToForm(name: string, draft: CharacterDraft): CharacterForm {
  return {
    ...emptyCharacter(),
    name: name.trim(),
    description: draft.description,
    personality: draft.personality,
    scenario: draft.scenario,
    greetings: [draft.greeting],
    exampleDialogue: draft.exampleDialogue,
    looks: draft.looks,
    tags: [...draft.tags],
  };
}

export function characterToForm(character: Character): CharacterForm {
  const { id: _id, avatarHash: _avatarHash, isOptimized: _isOptimized, ...fields } = character;
  return {
    ...fields,
    greetings: fields.greetings.length > 0 ? fields.greetings : [""],
    picture: undefined,
  };
}

/** What `characters.save` takes: no empty greetings, no blank or repeated tags. */
export function formToCharacter(
  form: CharacterForm,
  id?: string,
): CharacterFields & { id?: string; avatar?: Blob | null } {
  const { picture, ...fields } = form;
  const tags = [...new Set(form.tags.map((tag) => tag.trim()).filter(Boolean))];
  return {
    ...fields,
    name: form.name.trim(),
    nickname: form.nickname.trim(),
    greetings: form.greetings.filter((text) => text.trim()),
    tags,
    ...(id && { id }),
    ...(picture !== undefined && { avatar: picture }),
  };
}

export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/** "1 story uses this character." or "3 stories use this character." */
export const storiesUsing = (count: number, thing: string): string =>
  `${count === 1 ? "1 story uses" : `${count} stories use`} this ${thing}.`;
