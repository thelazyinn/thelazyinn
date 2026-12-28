import type { ChatMessage, DecideRequest, JsonObject, JsonValue, Person } from "@thelazyinn/sdk";

export const DEFAULT_STATS = [
  "Trust",
  "Affection",
  "Respect",
  "Confidence",
  "Curiosity",
  "Tension",
] as const;
export const STAT_COUNT = DEFAULT_STATS.length;
const TRAIL = 24;
const MOST_PEOPLE = 40;

/** Where a mood lies: from unpleasant (-1) to pleasant (1), and from calm (-1) to intense (1). */
type Point = { x: number; y: number };
export type Moment = Point & { word: string };
export type Mood = {
  name: string;
  /** By the stat's name, so renaming one starts it anew and leaves the others. */
  stats: Record<string, number>;
  /** What the last reply changed. */
  changes: Record<string, number>;
  /** Oldest first. The last one is now. */
  trail: Moment[];
  /** Where the newest reading started from, so the same message read again isn't counted twice. */
  last?: { message: string; stats: Record<string, number>; isPlaced: boolean };
};
export type Moods = { people: Record<string, Mood>; latest: string | null };

const WORDS: Record<string, Point & { means: string }> = {
  happy: { x: 0.8, y: 0.3, means: "glad, in good spirits" },
  excited: { x: 0.7, y: 0.85, means: "thrilled, full of energy" },
  amused: { x: 0.6, y: 0.2, means: "finds something funny, playful" },
  affectionate: { x: 0.8, y: 0, means: "warm and fond of someone" },
  proud: { x: 0.6, y: 0.4, means: "pleased with themselves or someone" },
  hopeful: { x: 0.5, y: 0.15, means: "expects something good" },
  relieved: { x: 0.55, y: -0.3, means: "a worry has gone" },
  calm: { x: 0.45, y: -0.75, means: "at ease, relaxed" },
  thoughtful: { x: 0.1, y: -0.45, means: "lost in thought, reflective" },
  curious: { x: 0.35, y: 0.3, means: "wants to know more" },
  surprised: { x: 0.1, y: 0.8, means: "caught off guard" },
  determined: { x: 0.25, y: 0.6, means: "set on doing something" },
  shy: { x: -0.05, y: 0.1, means: "bashful, flustered" },
  bored: { x: -0.35, y: -0.7, means: "not interested" },
  tired: { x: -0.35, y: -0.85, means: "worn out" },
  lonely: { x: -0.6, y: -0.45, means: "feels alone or left out" },
  sad: { x: -0.75, y: -0.4, means: "down, grieving" },
  guilty: { x: -0.6, y: 0, means: "ashamed of something they did" },
  jealous: { x: -0.6, y: 0.4, means: "envious or possessive" },
  wary: { x: -0.35, y: 0.3, means: "careful, doesn't trust this" },
  nervous: { x: -0.5, y: 0.6, means: "anxious, on edge" },
  annoyed: { x: -0.55, y: 0.35, means: "irritated" },
  angry: { x: -0.8, y: 0.8, means: "furious or close to it" },
  afraid: { x: -0.85, y: 0.7, means: "scared" },
};
const PLEASURE: Record<string, [number, string]> = {
  "very bad": [-0.9, "distressed, miserable or furious"],
  bad: [-0.45, "uncomfortable or unhappy"],
  neutral: [0, "neither good nor bad"],
  good: [0.45, "comfortable or content"],
  "very good": [0.9, "delighted, deeply happy"],
};
const ENERGY: Record<string, [number, string]> = {
  "very calm": [-0.9, "still, sleepy or serene"],
  calm: [-0.45, "relaxed and quiet"],
  alert: [0, "awake and attentive"],
  stirred: [0.45, "worked up, lively"],
  intense: [0.9, "overwhelmed, bursting with feeling"],
};
const LEVELS: Record<string, [number, string]> = {
  "very low": [12, "hardly any"],
  low: [32, "less than usual"],
  middle: [50, "neither low nor high, or the story doesn't say"],
  high: [68, "clearly there"],
  "very high": [88, "among the strongest it could be"],
};
const STEPS: Record<string, [number, string]> = {
  "fell a lot": [-14, "something in this reply broke or drained it"],
  fell: [-6, "a little less than before"],
  same: [0, "nothing in this reply changed it"],
  rose: [6, "a little more than before"],
  "rose a lot": [14, "something in this reply made it much stronger"],
};

const means = (all: Record<string, [number, string]>) =>
  Object.fromEntries(Object.entries(all).map(([option, [, text]]) => [option, text]));
const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const rounded = (value: number) => Math.round(value * 100) / 100;

/** Six different names. What is missing comes from the usual ones. */
export function statNames(typed: JsonValue | undefined): string[] {
  const names: string[] = [];
  const add = (name: string) => {
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 20);
    const isNew = names.every((other) => other.toLowerCase() !== clean.toLowerCase());
    if (clean && isNew && names.length < STAT_COUNT) names.push(clean);
  };
  if (typeof typed === "string") typed.split(/[,;\n]/).forEach(add);
  DEFAULT_STATS.forEach(add);
  // Someone may have named theirs after some of the usual ones only in other letters.
  for (let extra = 1; names.length < STAT_COUNT; extra += 1) add(`Stat ${extra}`);
  return names;
}

/** A participant gets a new id when a story is copied. The character stays the same. */
export const keyOf = (person: Pick<Person, "characterId" | "name">): string =>
  person.characterId ?? `name:${person.name.toLowerCase()}`;

/** Whose character was deleted from the library has only a name left, so the mood is found by that. */
export function moodOf(
  { people }: Moods,
  person: Pick<Person, "characterId" | "name">,
): { key: string; mood: Mood | undefined } {
  const key = keyOf(person);
  const mood = people[key];
  if (mood || person.characterId) return { key, mood };
  const name = person.name.toLowerCase();
  const left = Object.entries(people).find(([, one]) => one.name.toLowerCase() === name);
  return left ? { key: left[0], mood: left[1] } : { key, mood };
}

export function readMoods(value: JsonValue | undefined): Moods {
  const people: Moods["people"] = {};
  if (!isRecord(value) || !isRecord(value.people)) return { people, latest: null };
  const numbers = (from: JsonValue | undefined, low: number, high: number) =>
    Object.fromEntries(
      Object.entries(isRecord(from) ? from : {}).flatMap(([name, one]) =>
        typeof one === "number" && Number.isFinite(one) ? [[name, within(one, low, high)]] : [],
      ),
    );
  for (const [key, one] of Object.entries(value.people).slice(0, MOST_PEOPLE)) {
    if (!isRecord(one) || typeof one.name !== "string") continue;
    const trail = (Array.isArray(one.trail) ? (one.trail as readonly JsonValue[]) : []).flatMap(
      (at): Moment[] =>
        isRecord(at) &&
        typeof at.x === "number" &&
        typeof at.y === "number" &&
        typeof at.word === "string"
          ? [{ x: within(at.x, -1, 1), y: within(at.y, -1, 1), word: at.word.slice(0, 40) }]
          : [],
    );
    people[key] = {
      name: one.name,
      stats: numbers(one.stats, 0, 100),
      changes: numbers(one.changes, -100, 100),
      trail: trail.slice(-TRAIL),
      ...(isRecord(one.last) &&
        typeof one.last.message === "string" && {
          last: {
            message: one.last.message,
            stats: numbers(one.last.stats, 0, 100),
            isPlaced: one.last.isPlaced === true,
          },
        }),
    };
  }
  const latest = typeof value.latest === "string" && value.latest in people ? value.latest : null;
  return { people, latest };
}

/**
 * The mood a reading of `message` starts from. A stat it leaves out is asked for anew. That is all
 * of them when `isAfresh`, and what this same message had set when it was read before.
 */
export function startOf(
  mood: Mood | undefined,
  stats: readonly string[],
  message: string,
  isAfresh = false,
): Mood | undefined {
  if (!mood) return undefined;
  const again = mood.last?.message === message ? mood.last : undefined;
  const from = isAfresh ? {} : (again?.stats ?? mood.stats);
  return {
    name: mood.name,
    stats: Object.fromEntries(
      stats.flatMap((stat) => (from[stat] === undefined ? [] : [[stat, from[stat]]])),
    ),
    changes: {},
    trail: again?.isPlaced ? mood.trail.slice(0, -1) : mood.trail,
  };
}

type Question = DecideRequest["questions"][string];

/** `at` keeps the questions about two people apart. The first time, how strong a stat is; later, how it moved. */
export function questionsAbout(
  name: string,
  stats: readonly string[],
  before: Mood | undefined,
  at = "",
): Record<string, Question> {
  const all: Record<string, Question> = {
    [`${at}word`]: {
      question: `Which word fits best how ${name} feels at the end of the text?`,
      options: Object.fromEntries(Object.entries(WORDS).map(([word, one]) => [word, one.means])),
    },
    [`${at}pleasure`]: {
      question: `How pleasant is what ${name} feels at the end of the text?`,
      options: means(PLEASURE),
    },
    [`${at}energy`]: {
      question: `How strong and lively is ${name}'s feeling at the end of the text?`,
      options: means(ENERGY),
    },
  };
  stats.forEach((stat, i) => {
    all[`${at}stat${i}`] =
      before?.stats[stat] === undefined
        ? {
            question: `How high is ${name}'s "${stat}" at the end of the text? If it is a feeling, it is toward the person they are with.`,
            options: means(LEVELS),
          }
        : {
            question: `What did the last message do to ${name}'s "${stat}"? If it is a feeling, it is toward the person they are with.`,
            options: means(STEPS),
          };
  });
  return all;
}

type Answers = { readonly [name: string]: string | null };

/** Steps get smaller near the ends, so nobody is stuck at 0 or 100 after a few replies. */
function stepped(value: number, step: number): number {
  const room = step > 0 ? 100 - value : value;
  return Math.round(within(value + step * Math.min(1, room / 50), 0, 100));
}

/**
 * `start` comes from `startOf`, and `saved` is the mood as it stands.
 * `undefined` when nothing was answered, so there is nothing to keep.
 */
export function withAnswers(
  name: string,
  stats: readonly string[],
  start: Mood | undefined,
  answers: Answers,
  { at = "", message = "", saved = start }: { at?: string; message?: string; saved?: Mood } = {},
): Mood | undefined {
  const answer = (key: string) => answers[`${at}${key}`] ?? "";
  let isAnswered = false;
  const values: Record<string, number> = {};
  const changes: Record<string, number> = {};
  stats.forEach((stat, i) => {
    const old = start?.stats[stat];
    const said = answer(`stat${i}`);
    if (old === undefined) {
      const level = LEVELS[said]?.[0];
      if (level !== undefined) isAnswered = true;
      values[stat] = level ?? saved?.stats[stat] ?? 50;
      return;
    }
    const step = STEPS[said]?.[0];
    if (step !== undefined) isAnswered = true;
    const next = stepped(old, step ?? 0);
    values[stat] = next;
    if (next !== old) changes[stat] = next - old;
  });

  const word = WORDS[answer("word")];
  const pleasure = PLEASURE[answer("pleasure")]?.[0];
  const energy = ENERGY[answer("energy")]?.[0];
  const last = start?.trail.at(-1);
  let trail = saved?.trail ?? [];
  const isPlaced = Boolean(word) || pleasure !== undefined || energy !== undefined;
  if (isPlaced) {
    isAnswered = true;
    const between = (a: number | undefined, b: number | undefined, old: number | undefined) =>
      a !== undefined && b !== undefined ? (a + b) / 2 : (a ?? b ?? old ?? 0);
    const x = between(word?.x, pleasure, last?.x);
    const y = between(word?.y, energy, last?.y);
    // A mood carries over a little, so one reply bends the line instead of breaking it.
    const eased = (now: number, old: number | undefined) =>
      rounded(old === undefined ? now : old * 0.3 + now * 0.7);
    trail = [
      ...(start?.trail ?? []),
      {
        x: eased(x, last?.x),
        y: eased(y, last?.y),
        word: word ? answer("word") : (last?.word ?? "calm"),
      },
    ].slice(-TRAIL);
  }
  if (!isAnswered) return undefined;
  // Stats of an earlier choice of names stay, in case the user goes back to it.
  return {
    name,
    stats: { ...saved?.stats, ...values },
    changes,
    trail,
    last: { message, stats: start?.stats ?? {}, isPlaced },
  };
}

export function setStat(moods: Moods, key: string, stat: string, value: number): Moods {
  const mood = moods.people[key];
  if (!mood || !Number.isFinite(value)) return moods;
  const { [stat]: _gone, ...changes } = mood.changes;
  const stats = { ...mood.stats, [stat]: Math.round(within(value, 0, 100)) };
  const last = mood.last && {
    ...mood.last,
    stats: { ...mood.last.stats, [stat]: stats[stat] as number },
  };
  const next = { ...mood, stats, changes, ...(last && { last }) };
  return { ...moods, people: { ...moods.people, [key]: next } };
}

/** The end of the story as the model reads it, newest last. */
export function transcript(
  messages: readonly ChatMessage[],
  people: readonly Pick<Person, "id" | "name">[],
  most: { messages: number; letters: number },
): string {
  const names = new Map(people.map((person) => [person.id, person.name]));
  const text = messages
    .slice(-most.messages)
    .filter((message) => message.role !== "system" && message.text.trim())
    .map((message) => {
      const name = names.get(message.senderParticipantId ?? "");
      return `${name ?? (message.role === "user" ? "The user" : "Someone")}: ${message.text.trim()}`;
    })
    .join("\n\n");
  return text.length > most.letters ? `…${text.slice(-most.letters)}` : text;
}

const level = (value: number): string =>
  value < 20
    ? "very low"
    : value < 42
      ? "low"
      : value <= 58
        ? "moderate"
        : value <= 80
          ? "high"
          : "very high";

/** For the writer, in words: numbers tend to end up in the story. */
export function describe(mood: Mood, stats: readonly string[]): string {
  const word = mood.trail.at(-1)?.word;
  const values = stats
    .flatMap((stat) => {
      const value = mood.stats[stat];
      return value === undefined ? [] : [`${stat.toLowerCase()} ${level(value)}`];
    })
    .join(", ");
  return `${mood.name}${word ? ` feels ${word}` : ""}: ${values}.`;
}

/** What the drawing needs about one person. */
export function drawingOf(
  chatId: string,
  key: string,
  mood: Mood,
  stats: readonly string[],
): JsonObject {
  return {
    chatId,
    key,
    name: mood.name,
    stats: stats.map((name) => ({
      name,
      value: mood.stats[name] ?? 50,
      change: mood.changes[name] ?? 0,
    })),
    trail: mood.trail,
  };
}
