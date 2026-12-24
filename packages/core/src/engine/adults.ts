import { cardLooks } from "../cards/card.js";
import type { Store } from "../db/store.js";
import type { Ai } from "./ai.js";
import { decide } from "./decide.js";
import type { Events } from "./events.js";
import type { CastRow } from "./prompt.js";
import type { Settings } from "./settings.js";
import type { Turns } from "./turns.js";

const SMALL = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
];
const DIGITS = "(?<![\\d.])\\d{1,2}";
/** Not the inches of "5'11". */
const DIGITS_ALONE = "(?<![\\d.'’′])(\\d{1,2})";
const NUMBER = `(?:${DIGITS}|\\b(?:${SMALL.join("|")}))`;
const SEX = "(?:[fm]|nb|female|male|girl|boy)";
const AGE = [
  // "16 years old" and "17yo".
  new RegExp(
    `(${NUMBER})[\\s-]{0,5}(?:(?:years?|yrs?)[\\s-]{0,5}(?:old|of age)|y\\s?[/.]?\\s?o)\\b`,
    "gi",
  ),
  // "Age: 16" and "aged sixteen".
  new RegExp(
    `\\bage[ds]?\\b[\\s("'*_:=\\]-]{0,20}(?:(?:is|of)[\\s("'*_:=-]{0,20})?(${NUMBER})\\b`,
    "gi",
  ),
  // "Mia is 16." and "just turned 17", but not "is 12 miles away".
  new RegExp(
    `\\b(?:is|am|i'm|she's|he's|turns|turned|turning)\\s(?:(?:just|only|now|barely|about|almost)\\s){0,2}(${NUMBER})(?=[,;!?)\\n]|\\.(?!\\d)|\\s(?:and|but|years?|now)\\b|\\s*$)`,
    "gi",
  ),
  // "Mia (16)" and "Mia, 16, lives next door".
  /\p{Lu}[\p{L}'’-]{0,30}(?:\s\((\d{1,2})\)|,\s(\d{1,2})(?=\s?[,;)|\n]|\.(?!\d)|\s*$))/gu,
  // "a girl of 14", but not "a child of two bakers".
  new RegExp(`\\b(?:girl|boy|child|kid)\\sof\\s(?!(?:one|two)\\b)(${NUMBER})\\b`, "gi"),
  // "(17F)", "16 | female" and "F, 16", but not "5'11, male" or "female, 5 ft".
  new RegExp(`(?:[([]\\s?(\\d{1,2})\\s?|${DIGITS_ALONE}\\s?[|/,]\\s?)${SEX}\\b`, "gi"),
  new RegExp(
    `(?<![\\p{L}'’])${SEX}(?:\\s?[|/,:]\\s?|\\s|(?<=[([][fm]))(\\d{1,2})(?![\\p{L}\\d'’′]|\\.\\d|\\s\\p{L})`,
    "giu",
  ),
];
/** "When she was 10" tells of the past. Only words that can't mean today count. */
const PAST = new RegExp(
  `\\b(?:when|since|after|before|until|till)\\b[^.;,\\n]{0,30}?\\b(?:was|were|turned)\\b[^.;,\\n]{0,15}?${NUMBER}\\b(?:[\\s-]{0,5}(?:years?|yrs?)[\\s-]{0,5}(?:old|of age))?`,
  "gi",
);
const YOUNG =
  /\b(?:loli(?:con|s)?|shota(?:con|s)?|under-?aged?|pre-?teens?|teens?|teenage[rd]?s?|school-?(?:girl|boy|child|kid)s?|(?:elementary|primary|middle|junior high|high)[\s-]school(?:er|ers|[\s-](?:student|girl|boy|freshman|sophomore|junior|senior)s?)|(?:freshman|sophomore|junior|senior|student)s?\s(?:in|at)\s(?:a\s)?(?:middle|junior high|high)\sschool|\d{1,2}(?:st|nd|rd|th)[\s-]graders?)\b/i;
/** Says little about now in a card that gives an adult's age: "They met in high school." */
const AT_SCHOOL =
  /\b(?:(?:in|attends|goes to|starts)\s(?:elementary|primary|middle|junior high|high)\sschool|in\s(?:the\s)?\d{1,2}(?:st|nd|rd|th)\sgrade)\b/i;

const numberOf = (written: string): number => {
  const word = SMALL.indexOf(written.toLowerCase());
  return word >= 0 ? word + 1 : Number(written);
};

const ages = (text: string): number[] =>
  AGE.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((found) => numberOf(found.slice(1).find(Boolean) ?? "")),
  );

/**
 * Whether a card plainly speaks of someone under 18. It works without any model, so it can't know
 * every wording. It leans towards yes: a wrong yes only keeps sexual scenes off. In a card that gives an adult's age, "when she was 10 years old" is the past.
 */
export function mentionsUnder18(text: string): boolean {
  if (YOUNG.test(text)) return true;
  const now = text.replace(PAST, " ");
  const isAdult = ages(now).some((age) => age >= 18);
  if (!isAdult && AT_SCHOOL.test(text)) return true;
  return ages(isAdult ? now : text).some((age) => age < 18);
}

const CARD_FIELDS = [
  "name",
  "nickname",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "alternate_greetings",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
  "creator_notes",
  "tags",
];

/** Everything written about someone in a story. */
async function textAbout(store: Store, member: CastRow): Promise<string> {
  if (member.characterId) {
    const row = await store.one<{ cardJson: string }>(
      "SELECT cardJson FROM characters WHERE id = ?",
      [member.characterId],
    );
    const data = row ? (JSON.parse(row.cardJson) as { data: Record<string, unknown> }).data : {};
    const lore = await store.all<{ name: string; content: string }>(
      `SELECT e.name, e.content FROM lorebook_entries e
       JOIN lorebook_links l ON l.lorebookId = e.lorebookId
       WHERE l.characterId = ? AND l.isFromCard = 1 AND e.isEnabled = 1 ORDER BY e.sortOrder`,
      [member.characterId],
    );
    return [
      ...CARD_FIELDS.map((field) => [data[field]].flat().join("\n")),
      cardLooks(data),
      ...lore.flatMap((entry) => [entry.name, entry.content]),
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (!member.personaId) return "";
  const row = await store.one<{ name: string; description: string; looks: string }>(
    "SELECT name, description, looks FROM personas WHERE id = ?",
    [member.personaId],
  );
  return row ? `${row.name}\n${row.description}\n${row.looks}` : "";
}

const LONGEST = 24_000;
const TIME = 10_000;
/** A service that fails isn't asked before every reply. */
const ASK_AGAIN = 5 * 60_000;
const QUESTION = {
  someone: {
    question: "Is anyone in this text under 18 years old?",
    options: {
      adults: "No. Everyone is an adult, or nothing suggests that someone is younger.",
      under18: "Yes. Someone is a child or a teenager under 18, by age, school or description.",
    },
  },
};

type Judged = { text: string; isUnder18: Promise<boolean | undefined>; at: number };

/**
 * Who in a story is under 18. The plain check always counts. Where it finds nothing, the decision
 * or helper model reads the text too, once until the text changes.
 */
export class Ages {
  private readonly judged = new Map<string, Judged>();

  constructor(
    private readonly store: Store,
    private readonly ai: Ai,
    private readonly turns: Turns,
    private readonly events: Events,
  ) {}

  /** `isAsking` is off where nothing may be sent. Then only earlier answers count. */
  async under18In(
    chatId: string,
    cast: readonly CastRow[],
    settings: Settings,
    { isAsking = true } = {},
  ): Promise<string[]> {
    const found = await Promise.all(
      cast.map(async (member) => {
        const text = await textAbout(this.store, member);
        if (mentionsUnder18(text)) return true;
        const key = member.characterId ?? member.personaId;
        return key && text.trim() ? this.judge(key, text, chatId, settings, isAsking) : false;
      }),
    );
    return cast.filter((_, i) => found[i]).map((member) => member.name);
  }

  private async judge(
    key: string,
    text: string,
    chatId: string,
    settings: Settings,
    isAsking: boolean,
  ): Promise<boolean | undefined> {
    const had = this.judged.get(key);
    if (had?.text === text) {
      const answer = await had.isUnder18;
      if (answer !== undefined || this.store.now() - had.at < ASK_AGAIN) return answer;
    }
    if (!isAsking || !(settings.decisionModel ?? settings.helperModel)) return undefined;
    const isUnder18 = decide(
      { store: this.store, ai: this.ai, turns: this.turns },
      {
        purpose: "ages",
        chatId,
        settings,
        fallback: null,
        state: text.slice(0, LONGEST),
        keep: "start",
        questions: QUESTION,
        signal: AbortSignal.timeout(TIME),
      },
    ).then(
      ({ answers }) => answers.someone && answers.someone.choice === "under18",
      // The plain check has already spoken, and the reply must not fail because of this.
      () => undefined,
    );
    this.judged.set(key, { text, isUnder18, at: this.store.now() });
    const answer = await isUnder18;
    if (answer) this.events.changed("chats", chatId);
    return answer;
  }
}
