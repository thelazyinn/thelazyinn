import type { Ability, ModelInfo } from "@thelazyinn/core";

export type ListedModel = {
  id: string;
  info: ModelInfo;
  alsoAt?: { name: string; info: ModelInfo }[];
  tip?: { place: number; why: string };
};

/** The most models drawn at once. Some services list hundreds. */
export const MAX_SHOWN = 100;

export const modelName = (model: ListedModel): string => model.info.name ?? model.id;

/** Models that contain every word typed, best matches first. `total` counts all matches. */
export function searchModels(
  models: readonly ListedModel[],
  query: string,
  limit = MAX_SHOWN,
): { shown: ListedModel[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { shown: models.slice(0, limit), total: models.length };
  const rank = (model: ListedModel) => {
    const id = model.id.toLowerCase();
    const name = modelName(model).toLowerCase();
    const typed = words.join(" ");
    if (id === typed || name === typed) return 0;
    return id.startsWith(typed) || name.startsWith(typed) ? 1 : 2;
  };
  const found = models
    .filter((model) => {
      const { family = "", shared = "" } = model.info.known ?? {};
      const text = `${model.id} ${modelName(model)} ${family} ${shared}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .map((model, index) => ({ model, index, rank: rank(model) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  return { shown: found.slice(0, limit).map((row) => row.model), total: found.length };
}

/** The recommended ones, best first. */
export const recommended = (models: readonly ListedModel[]): ListedModel[] =>
  models.filter((model) => model.tip).sort((a, b) => (a.tip?.place ?? 0) - (b.tip?.place ?? 0));

export function formatCount(count: number): string {
  if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}K`;
  return String(Math.round(count));
}

/** US dollars, with more digits for tiny amounts. */
export function formatDollars(amount: number): string {
  if (amount === 0) return "$0";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount < 10 ? Number(amount.toFixed(2)) : Math.round(amount)}`;
}

export function formatMemory(contextWindow: number | undefined): string {
  return contextWindow === undefined
    ? "Memory size unknown"
    : `Remembers about ${formatCount(Math.round(contextWindow * 0.75))} words`;
}

export function formatPrice(price: ModelInfo["price"]): string {
  if (!price) return "Price unknown";
  if (price.input === 0 && price.output === 0) return "Free";
  return `${formatDollars(price.input)} in, ${formatDollars(price.output)} out per million`;
}

/** Characters read out in an hour. */
const HOUR_OF_TEXT = 54_000;
const speechFacts = ({ speech }: ModelInfo): string[] => {
  if (speech?.perCharacter === undefined && speech?.perSecond === undefined) {
    return ["Price unknown"];
  }
  const hour = (speech.perCharacter ?? 0) * HOUR_OF_TEXT + (speech.perSecond ?? 0) * 3600;
  return [hour === 0 ? "Free" : `About ${formatDollars(hour)} for an hour of reading`];
};

const paintFacts = ({ paint, can }: ModelInfo): string[] => [
  !paint
    ? can
      ? "Makes pictures"
      : "The service doesn't say what it can do"
    : paint.references === 0
      ? "Works from words only"
      : `Uses up to ${paint.references} reference ${paint.references === 1 ? "picture" : "pictures"}`,
  ...(paint?.perPicture !== undefined
    ? [paint.perPicture === 0 ? "Free" : `From ${formatDollars(paint.perPicture)} a picture`]
    : []),
];

const dictationFacts = ({ dictation }: ModelInfo): string[] =>
  dictation
    ? [(dictation.words ?? 0) > 0 ? "Learns names" : "Can't learn names"]
    : ["Takes dictation"];

const priceFact = (info: ModelInfo, ability: Ability): string | undefined => {
  if (ability === "pictures") return paintFacts(info)[1];
  if (ability === "speech") return speechFacts(info)[0];
  return ability === "dictation" ? undefined : formatPrice(info.price);
};

/** Which other connections have this model, and for how much. */
export const describeOthers = (model: ListedModel, ability: Ability): string | undefined =>
  model.alsoAt &&
  `Also at ${model.alsoAt
    .map(({ name, info }) => [name, priceFact(info, ability)].filter(Boolean).join(": "))
    .join(" · ")}`;

/** The facts worth showing beside a model, in plain words, for what it is chosen for. */
export function describeModel(info: ModelInfo, ability: Ability = "text"): string[] {
  const facts = factsFor(info, ability);
  return info.known?.isRetiring ? [...facts, "The service will remove it"] : facts;
}

function factsFor(info: ModelInfo, ability: Ability): string[] {
  if (ability === "pictures") return paintFacts(info);
  if (ability === "speech") return speechFacts(info);
  if (ability === "dictation") return dictationFacts(info);
  return [
    formatMemory(info.contextWindow),
    formatPrice(info.price),
    ...(info.pictures ? ["Sees pictures"] : []),
    ...(info.thinking ? ["Can think first"] : []),
  ];
}
