import type { PlatformBridge } from "@thelazyinn/platform";
import { isRecord, num, texts } from "./http.js";
import { MAX_REFERENCES } from "./pictures.js";
import type { Ability, KnownModel, ListedModel, ModelInfo, ServiceAdapter } from "./types.js";

/** What the shared model database (models.dev, version 2) says about one service's models. */
export type DatabaseFile = Map<string, Record<string, unknown>>;

const LONGEST_WAIT = 20_000;
/** About what every service gets out of one token. */
const CHARACTERS_PER_TOKEN = 4;

/**
 * One service's file, or nothing when it can't be read: the app works without it. The request says
 * nothing about the user, only which service it is about.
 */
export async function readDatabase(
  platform: Pick<PlatformBridge, "streamFetch">,
  address: string,
  service: string,
): Promise<DatabaseFile | undefined> {
  try {
    const response = await platform.streamFetch({
      url: `${address}/providers/${service}.json`,
      method: "GET",
      signal: AbortSignal.timeout(LONGEST_WAIT),
    });
    if (!response.ok) return undefined;
    const body: unknown = JSON.parse(await response.text());
    if (!isRecord(body) || !isRecord(body.models)) return undefined;
    return new Map(
      Object.entries(body.models).filter((entry): entry is [string, Record<string, unknown>] =>
        isRecord(entry[1]),
      ),
    );
  } catch {
    return undefined;
  }
}

const withoutNumbers = (id: string) => id.toLowerCase().replace(/-\d+(\.\d+)*(?=-|$)/g, "");

/**
 * Finds each listed model in the database. A name can lack its number there, as `gemini-helium`
 * does for `gemini-4-helium`. That counts only when nothing else could be meant.
 */
export function matchModels(
  ids: readonly string[],
  file: DatabaseFile,
): Map<string, Record<string, unknown>> {
  const found = new Map<string, Record<string, unknown>>();
  const unmatched = new Map<string, string[]>();
  for (const id of ids) {
    const row = file.get(id);
    if (row) found.set(id, row);
    else {
      const bare = withoutNumbers(id);
      unmatched.set(bare, [...(unmatched.get(bare) ?? []), id]);
    }
  }
  for (const [bare, [id, ...others]] of unmatched) {
    const row = file.get(bare);
    if (id && row && others.length === 0 && !found.has(bare)) found.set(id, row);
  }
  return found;
}

const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((inner, key) => (isRecord(inner) ? inner[key] : undefined), value);

function priceIn(cost: unknown): ModelInfo["price"] {
  const input = num(at(cost, "text", "input", "price"));
  const output = num(at(cost, "text", "output", "price"));
  if (input === undefined || output === undefined || at(cost, "text", "input", "unit")) {
    return undefined;
  }
  const cacheRead = num(at(cost, "text", "input", "cache", "read"));
  const write = at(cost, "text", "input", "cache", "write");
  const cacheWrite = num(isRecord(write) ? write["5m"] : write);
  return {
    input,
    output,
    ...(cacheRead !== undefined && { cacheRead }),
    ...(cacheWrite !== undefined && { cacheWrite }),
  };
}

function speechIn(cost: unknown, soundTokens: number | undefined): ModelInfo["speech"] {
  const text = num(at(cost, "text", "input", "price"));
  const isByCharacter = at(cost, "text", "input", "unit") === "character";
  const unit = at(cost, "audio", "output", "unit");
  const sound = num(at(cost, "audio", "output", "price") ?? at(cost, "text", "output", "price"));
  const perCharacter =
    text === undefined ? undefined : text / 1e6 / (isByCharacter ? 1 : CHARACTERS_PER_TOKEN);
  const perSecond =
    sound === undefined
      ? undefined
      : unit === "second"
        ? sound
        : unit === "minute"
          ? sound / 60
          : soundTokens && (sound * soundTokens) / 1e6;
  // Half a price would look like a cheap model.
  if (sound !== undefined && perSecond === undefined) return undefined;
  if (perCharacter === undefined && perSecond === undefined) return undefined;
  return {
    ...(perCharacter !== undefined && { perCharacter }),
    ...(perSecond !== undefined && { perSecond }),
  };
}

function paintIn(
  row: Record<string, unknown>,
  pictureTokens: number | undefined,
): ModelInfo["paint"] {
  const price = num(at(row.cost, "image", "output", "price"));
  if (price === undefined) return undefined;
  const unit = at(row.cost, "image", "output", "unit");
  const perPicture =
    unit === "image" || unit === "megapixel"
      ? price
      : unit === undefined && pictureTokens
        ? (price * pictureTokens) / 1e6
        : undefined;
  if (perPicture === undefined) return undefined;
  const takesPictures = texts(at(row, "modalities", "input")).some((one) => /^image/.test(one));
  return { references: takesPictures ? MAX_REFERENCES : 0, perPicture };
}

/** A price that holds until a day, such as half off until the year ends. */
function offerIn(cost: unknown): KnownModel["offer"] {
  const rules = at(cost, "multipliers");
  for (const rule of Array.isArray(rules) ? rules : []) {
    const when = at(rule, "when");
    const before = Date.parse(String(at(when, "date", "lt")));
    const share = num(at(rule, "factor"));
    if (isRecord(when) && Object.keys(when).length === 1 && before && share !== undefined) {
      return { before, share };
    }
  }
  return undefined;
}

/** The part of a database row that the app uses, small enough to keep beside each model. */
export function readKnown(
  row: Record<string, unknown> | undefined,
  { database }: ServiceAdapter,
  now: number,
): KnownModel {
  if (!row) return { readAt: now, info: {} };
  const word = (key: string) => (typeof row[key] === "string" ? (row[key] as string) : undefined);
  const kind = word("type");
  const thinks = at(row, "capabilities", "reasoning", "supported");
  const isLiveOnly = isRecord(row.api) && Object.keys(row.api).join() === "bidi-generate-content";
  const offer = offerIn(row.cost);
  const info: ModelInfo = {
    name: word("name"),
    contextWindow: num(at(row, "limit", "context")) || undefined,
    maxTokens: num(at(row, "limit", "output")) || undefined,
    pictures: texts(at(row, "modalities", "input")).some((one) => /^image/.test(one)),
    thinking: typeof thinks === "boolean" ? thinks : undefined,
    price: kind === "speech" || kind === "image" ? undefined : priceIn(row.cost),
    speech: kind === "speech" ? speechIn(row.cost, database?.soundTokens) : undefined,
    paint: kind === "image" ? paintIn(row, database?.pictureTokens) : undefined,
  };
  return {
    readAt: now,
    shared: word("canonical_id"),
    family: word("family"),
    ...(kind && { kind }),
    ...(isLiveOnly && { isLiveOnly }),
    ...(row.status === "deprecated" && { isRetiring: true }),
    ...(offer && { offer }),
    info,
  };
}

const KINDS: Record<string, Ability[]> = {
  image: ["pictures"],
  speech: ["speech"],
  transcription: ["dictation"],
  decision: ["decisions"],
};

/** What a model does, going by the database first and its name second. */
export function abilitiesKnown({ info }: ListedModel, guess: Ability[]): Ability[] {
  const { kind, isLiveOnly } = info.known ?? {};
  if (!kind) return guess;
  if (isLiveOnly) return [];
  if (kind === "chat") return guess.includes("text") ? guess : ["text"];
  return KINDS[kind] ?? [];
}

const told = <T extends object>(value: T | undefined): Partial<T> =>
  Object.fromEntries(
    Object.entries(value ?? {}).filter(([, one]) => one !== undefined),
  ) as Partial<T>;

/** Everything about a model. What the service says itself always wins. */
export function withKnown(said: ModelInfo, now: number): ModelInfo {
  if (!said.known) return said;
  const { info, offer } = said.known;
  const share = offer && now < offer.before ? offer.share : 1;
  const cut = <T extends object>(prices: T | undefined, ...others: (keyof T)[]): T | undefined =>
    prices &&
    (Object.fromEntries(
      Object.entries(prices).map(([key, value]) => [
        key,
        typeof value === "number" && !others.includes(key as keyof T) ? value * share : value,
      ]),
    ) as T);
  const speech = { ...cut(info.speech), ...told(said.speech) };
  const paint = said.paint ?? cut(info.paint, "references");
  return {
    ...told(info),
    ...told(said),
    ...((said.price ?? info.price) && { price: said.price ?? cut(info.price) }),
    ...(Object.keys(speech).length > 0 && { speech }),
    ...(paint && {
      paint: { ...paint, perPicture: paint.perPicture ?? cut(info.paint)?.perPicture },
    }),
  };
}
