import { base64ToUtf8, utf8ToBase64 } from "./base64.js";
import { isPng, readPngText, writePngText } from "./png.js";

const CARD_KEYWORDS: ReadonlySet<string> = new Set(["chara", "ccv3"]);

type Json = Record<string, unknown>;

/** A lorebook in the shape the database keeps, without ids. */
export type LorebookData = {
  name: string;
  description: string;
  scanDepth: number | null;
  tokenBudget: number | null;
  recursiveScanning: boolean;
  extras: Json;
  entries: LorebookEntryData[];
};

export type LorebookEntryData = {
  name: string;
  content: string;
  keys: string[];
  isEnabled: boolean;
  rules: Json;
  priority: number;
  sortOrder: number;
  extras: Json;
};

export type ImportedCard = {
  name: string;
  /** The whole card, unknown fields included, without its built-in lorebook. */
  card: Json;
  lorebook: LorebookData | null;
  greetings: string[];
  tags: string[];
  /** The picture, when the card came as a PNG. */
  png: Uint8Array | null;
};

export class CardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CardError";
  }
}

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(base64ToUtf8(trimmed));
    } catch {
      return undefined;
    }
  }
}

const V1_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
] as const;

/** Brings a v1, v2 or v3 card to the v2/v3 shape, keeping every field it doesn't know. */
function normalize(raw: unknown): Json {
  if (!isObject(raw)) throw new CardError("The card isn't a JSON object");
  if (isObject(raw.data)) {
    const spec = typeof raw.spec === "string" ? raw.spec : "chara_card_v2";
    return {
      ...raw,
      spec,
      spec_version: str(raw.spec_version) || (spec === "chara_card_v3" ? "3.0" : "2.0"),
    };
  }
  // A v1 card is flat. Its top-level fields become the v2 data, unknown ones kept.
  if (V1_FIELDS.some((field) => field in raw)) {
    return { spec: "chara_card_v2", spec_version: "2.0", data: { ...raw } };
  }
  throw new CardError("This doesn't look like a character card");
}

export function readCharacterBook(book: Json, fallbackName: string): LorebookData {
  const { name, description, scan_depth, token_budget, recursive_scanning, entries, ...extras } =
    book;
  const list = Array.isArray(entries) ? entries.filter(isObject) : [];
  return {
    name: str(name) || fallbackName,
    description: str(description),
    scanDepth: typeof scan_depth === "number" ? scan_depth : null,
    tokenBudget: typeof token_budget === "number" ? token_budget : null,
    recursiveScanning: recursive_scanning === true,
    extras,
    entries: list.map((entry, index) => {
      const {
        keys,
        content,
        enabled,
        insertion_order,
        priority,
        name: entryName,
        comment,
        secondary_keys,
        selective,
        case_sensitive,
        constant,
        position,
        use_regex,
        ...rest
      } = entry;
      const rules: Json = {};
      if (secondary_keys !== undefined) rules.secondaryKeys = strings(secondary_keys);
      if (selective !== undefined) rules.selective = selective === true;
      if (case_sensitive !== undefined) rules.caseSensitive = case_sensitive === true;
      if (constant !== undefined) rules.constant = constant === true;
      if (position !== undefined) rules.position = position;
      if (use_regex !== undefined) rules.useRegex = use_regex === true;
      const entryExtras: Json = { ...rest };
      if (comment !== undefined) entryExtras.comment = comment;
      const keyList = strings(keys);
      return {
        name: str(entryName) || str(comment) || keyList[0] || `Entry ${index + 1}`,
        content: str(content),
        keys: keyList,
        isEnabled: enabled !== false,
        rules,
        priority: typeof priority === "number" ? priority : 0,
        sortOrder: typeof insertion_order === "number" ? insertion_order : index,
        extras: entryExtras,
      };
    }),
  };
}

/** The reverse of `readCharacterBook`, for export. */
export function toCharacterBook(book: LorebookData): Json {
  const out: Json = { ...book.extras, name: book.name };
  if (book.description) out.description = book.description;
  if (book.scanDepth !== null) out.scan_depth = book.scanDepth;
  if (book.tokenBudget !== null) out.token_budget = book.tokenBudget;
  out.recursive_scanning = book.recursiveScanning;
  out.entries = book.entries.map((entry) => {
    const e: Json = { ...entry.extras };
    e.keys = entry.keys;
    e.content = entry.content;
    e.enabled = entry.isEnabled;
    e.insertion_order = entry.sortOrder;
    e.priority = entry.priority;
    e.name = entry.name;
    const r = entry.rules;
    if (r.secondaryKeys !== undefined) e.secondary_keys = r.secondaryKeys;
    if (r.selective !== undefined) e.selective = r.selective;
    if (r.caseSensitive !== undefined) e.case_sensitive = r.caseSensitive;
    if (r.constant !== undefined) e.constant = r.constant;
    if (r.position !== undefined) e.position = r.position;
    if (r.useRegex !== undefined) e.use_regex = r.useRegex;
    if (e.extensions === undefined) e.extensions = {};
    return e;
  });
  if (out.extensions === undefined) out.extensions = {};
  return out;
}

export const MAX_CARD_LOOKS = 2000;

/** What the character looks like, from the card's own extension data. Never longer than the cap. */
export function cardLooks(data: Json): string {
  const lazyinn = isObject(data.extensions) ? data.extensions.lazyinn : undefined;
  return isObject(lazyinn) ? str(lazyinn.looks).slice(0, MAX_CARD_LOOKS) : "";
}

/** True when the card was created or tidied for The Lazy Inn. */
export function cardIsOptimized(data: Json): boolean {
  const lazyinn = isObject(data.extensions) ? data.extensions.lazyinn : undefined;
  return isObject(lazyinn) && lazyinn.optimized === 1;
}

/** Cards come from strangers: a looks text that isn't text, or is too long, is cut back. */
function limitLooks(data: Json): void {
  const extensions = data.extensions;
  if (!isObject(extensions) || !isObject(extensions.lazyinn) || !("looks" in extensions.lazyinn)) {
    return;
  }
  const { looks, ...rest } = extensions.lazyinn;
  const kept = typeof looks === "string" ? looks.slice(0, MAX_CARD_LOOKS) : "";
  data.extensions = {
    ...extensions,
    lazyinn: kept ? { ...rest, looks: kept } : rest,
  };
}

function fromParsed(raw: unknown, png: Uint8Array | null): ImportedCard {
  const card = normalize(raw);
  const data = { ...(card.data as Json) };
  const name = str(data.name).trim();
  if (!name) throw new CardError("The card has no name");
  let lorebook: LorebookData | null = null;
  if (isObject(data.character_book)) {
    lorebook = readCharacterBook(data.character_book, `${name} lorebook`);
  }
  delete data.character_book;
  limitLooks(data);
  const greetings = [str(data.first_mes), ...strings(data.alternate_greetings)].filter(
    (g) => g.trim().length > 0,
  );
  return { name, card: { ...card, data }, lorebook, greetings, tags: strings(data.tags), png };
}

/** Reads a card from a PNG or a JSON file. Prefers the v3 chunk, then v2. */
export function parseCard(bytes: Uint8Array): ImportedCard {
  if (isPng(bytes)) {
    const text = readPngText(bytes, CARD_KEYWORDS);
    for (const keyword of ["ccv3", "chara"]) {
      const value = text.get(keyword);
      if (value === undefined) continue;
      const parsed = parseJsonText(value);
      if (parsed === undefined) continue;
      try {
        return fromParsed(parsed, bytes);
      } catch {
        // The other chunk may still hold a good card.
      }
    }
    throw new CardError("The picture has no character card in it");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CardError("The file is neither a PNG nor JSON text");
  }
  const parsed = parseJsonText(text);
  if (parsed === undefined) throw new CardError("The file isn't valid JSON");
  return fromParsed(parsed, null);
}

/** The card as it leaves the app, with its built-in lorebook put back. */
export function cardForExport(card: Json, lorebook: LorebookData | null): Json {
  const data = { ...(card.data as Json) };
  if (lorebook) data.character_book = toCharacterBook(lorebook);
  return { ...card, data };
}

/** v2 readers want spec v2 in `chara`; v3 readers read `ccv3`. */
function asV2(card: Json): Json {
  return { ...card, spec: "chara_card_v2", spec_version: "2.0" };
}

function asV3(card: Json): Json {
  return { ...card, spec: "chara_card_v3", spec_version: "3.0" };
}

export function exportCardJson(card: Json, lorebook: LorebookData | null): string {
  return JSON.stringify(cardForExport(card, lorebook), null, 2);
}

/** Writes the card into a PNG the way other card apps read it: base64 JSON in `chara` and `ccv3`. */
export function exportCardPng(
  card: Json,
  lorebook: LorebookData | null,
  picture: Uint8Array,
): Uint8Array {
  const full = cardForExport(card, lorebook);
  return writePngText(picture, {
    chara: utf8ToBase64(JSON.stringify(asV2(full))),
    ccv3: utf8ToBase64(JSON.stringify(asV3(full))),
  });
}

/** Fills {{char}} and {{user}} (and the old <BOT> and <USER>) in a greeting. */
export function fillNames(text: string, names: { char: string; user: string }): string {
  return text.replace(/\{\{\s*(char|user)\s*\}\}|<(BOT|USER)>/gi, (_, macro, tag) =>
    String(macro ?? tag).toLowerCase() === "user" ? names.user : names.char,
  );
}
