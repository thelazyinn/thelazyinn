import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";

/** Raise `version` when a text changes, so someone who edited it can be told there is a new one. */
const PROMPTS = {
  chooseSpeaker: {
    version: 1,
    name: "Choosing who speaks",
    text: `You decide who speaks next in a roleplay scene. Read the latest messages and pick the character who would most naturally react now. Vary who speaks when several fit.

Characters: {{names}}

Answer with one name from the list and nothing else.`,
  },
  title: {
    version: 1,
    name: "Naming a story",
    text: "Give this story a short title of two to five words that hints at its mood or place. Answer with the title only, without quotes or a full stop.",
  },
  writeAsMe: {
    version: 1,
    name: "Write as me",
    text: "[Write the next message as {{user}}, not as any other character. Match the voice, length and perspective of {{user}}'s earlier messages. Write only that message.]",
  },
  continue: {
    version: 1,
    name: "Continuing a reply",
    text: "[Continue your last message from exactly where it stops. Don't repeat any of it and don't comment on it.]",
  },
  nextReply: {
    version: 1,
    name: "Replying without a message",
    text: "[{{user}} waits. Write {{char}}'s next reply and move the scene forward.]",
  },
  speakWithNarrator: {
    version: 1,
    name: "Voice mode with a narrator",
    text: `[How to write the next reply. Follow this even where earlier replies were written differently.
This is a live spoken story, and {{user}} can only listen. Two voices can speak, each on its own line:
Scene: the narrator. Sets the stage: where we are now, what happens around us, who or what appears, what came of the last thing {{user}} did. One to three short sentences, spoken to {{user}} as "you". Never says how {{char}} talks, looks or feels, and never repeats or announces {{char}}'s words.
{{char}}: [two to five words on how it is said] the words {{char}} says out loud, as "I" to "you". One to three short sentences, the way people talk. No actions, no quotation marks, no asterisks.
- Use Scene only when the place changes, time passes, something happens or {{user}} did something with a result. In plain talk, leave it out and only {{char}} speaks.
- At most one Scene line, and it comes first. {{char}} nearly always speaks after it.
- A line that ends in a dash was cut off there. Nobody heard the rest.
- With several people around, {{char}} may also talk to them, and answers what one of them just said.
- The words, acts and thoughts of {{user}} are up to {{user}}. Stop where someone can answer.]`,
  },
  speakAlone: {
    version: 1,
    name: "Voice mode without a narrator",
    text: `[How to write the next reply. Follow this even where earlier replies were written differently.
This is a live spoken conversation, and {{user}} can only listen. Write one line:
{{char}}: [two to five words on how it is said] the words {{char}} says out loud, as "I" to "you". One to three short sentences, the way people talk.
- Only words that are spoken. No narration, no actions, no quotation marks, no asterisks.
- A line that ends in a dash was cut off there. Nobody heard the rest.
- With several people around, {{char}} may also talk to them, and answers what one of them just said.
- The words, acts and thoughts of {{user}} are up to {{user}}. Stop where someone can answer.]`,
  },
  addSounds: {
    version: 1,
    name: "Sound effects",
    text: `[This story is heard with sound effects. When something that happens makes a clear sound, put a tag at that place in the text: <sfx: heavy wooden door slams>
- In two to six plain English words: what makes the sound, and how. Always in English, whatever language the story is in.
- When it isn't close by, or not of normal loudness, say so after a bar: <sfx: dog barks | far>. The words for this are far, behind wall, soft and loud.
- Only for things that really happen and can be heard. Never for voices, music, or what goes on all the time, such as rain.
- At most two in a reply, and none when nothing makes a sound. The tag is played, never read out, so the text around it must make sense without it.]`,
  },
  findWords: {
    version: 1,
    name: "Finding words for dictation",
    text: `Find the words in a story that a dictation service would spell wrong, so that it can be told to expect them.

Take names of people, creatures, places, shops, ships, groups and things, and words made up for this story, such as those of a science fiction or fantasy world. Leave out ordinary words, well-known names and places, and anything a dictionary has.`,
  },
  rememberFacts: {
    version: 1,
    name: "Memory: finding facts",
    text: `List the facts from this part of a long roleplay that a careful reader would remember much later.

Give 12 to 25 facts. Cover events, promises, objects and who has them, names and nicknames, passwords and signals, injuries, likes, fears, places, feelings between people, and anything that changed. Things mentioned only once and in passing count most: what someone was given or paid with, what a thing was called or looked like, what they can't eat, how they got in, what was lost.

Grade 3 = concrete and one of a kind; 2 = useful; 1 = mood or background.`,
  },
  rememberChapter: {
    version: 1,
    name: "Memory: writing a chapter",
    text: "Condense this part of a long roleplay: what happens in one sentence, and a recap that keeps the names, places and feelings that matter later.",
  },
  rememberChanges: {
    version: 1,
    name: "Memory: what is no longer true",
    text: `For each pair of facts from a story, decide: after the later fact, is the earlier fact still true today? Answer "replaced" only if both are about the very same thing and the later one makes the earlier one untrue now, for example an object that moved, was given away or broke, or a habit that ended. Past events stay true: "keep". When unsure: "keep".`,
  },
  findMemories: {
    version: 1,
    name: "Memory: where to look",
    text: "A roleplay goes on. Which earlier scenes does the character need to remember to answer the last message? Pick them from the guide, and think of the words that stood there.",
  },
  performScript: {
    version: 1,
    name: "Performing a message",
    text: `You are the script editor of an audio drama. Turn a passage from a roleplay story into a script that actors will perform.

Give each spoken line to the person who says it, going by the text around it. Give everything else to the Narrator. Narration may be made easier to listen to: turn marks, symbols and lists into natural sentences, and drop a short "she says" when the voice already shows who speaks. Never add events, and never shorten the story.

Choose feelings from what happens in the passage. Let them build and fade instead of changing with every line, and keep the Narrator steady.`,
  },
} as const;

export type HiddenPromptKey = keyof typeof PROMPTS;
export type HiddenPrompt = {
  key: HiddenPromptKey;
  name: string;
  text: string;
  original: string;
  isChanged: boolean;
  /** The app's own text changed after the user edited theirs. */
  hasNewOriginal: boolean;
};

export async function hiddenPrompts(store: Store): Promise<HiddenPrompt[]> {
  const rows = await store.all<{ promptKey: string; text: string; basedOnVersion: number }>(
    "SELECT promptKey, text, basedOnVersion FROM prompt_overrides",
  );
  const own = new Map(rows.map((row) => [row.promptKey, row]));
  return (Object.keys(PROMPTS) as HiddenPromptKey[]).map((key) => {
    const { name, text, version } = PROMPTS[key];
    const mine = own.get(key);
    return {
      key,
      name,
      text: mine?.text ?? text,
      original: text,
      isChanged: mine !== undefined,
      hasNewOriginal: mine !== undefined && mine.basedOnVersion < version,
    };
  });
}

export async function hiddenPrompt(
  store: Store,
  key: HiddenPromptKey,
  values: Record<string, string> = {},
): Promise<string> {
  const row = await store.one<{ text: string }>(
    "SELECT text FROM prompt_overrides WHERE promptKey = ?",
    [key],
  );
  return (row?.text ?? PROMPTS[key].text).replace(
    /\{\{\s*(\w+)\s*\}\}/g,
    (match, name: string) => values[name] ?? match,
  );
}

/** Saves the user's version of a prompt, or goes back to the original with `null`. */
export function hiddenPromptStatement(
  store: Store,
  key: HiddenPromptKey,
  text: string | null,
): SqlStatement {
  if (text === null)
    return { sql: "DELETE FROM prompt_overrides WHERE promptKey = ?", params: [key] };
  return {
    sql: `INSERT INTO prompt_overrides (promptKey, text, basedOnVersion, updatedAt) VALUES (?, ?, ?, ?)
          ON CONFLICT (promptKey) DO UPDATE SET text = excluded.text, basedOnVersion = excluded.basedOnVersion, updatedAt = excluded.updatedAt`,
    params: [key, text, PROMPTS[key].version, store.now()],
  };
}
