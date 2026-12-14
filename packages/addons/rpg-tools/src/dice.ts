export type RandomInt = (below: number) => number;
export type RollMode = "normal" | "advantage" | "disadvantage";

type Keep = { readonly kind: "kh" | "kl" | "dh" | "dl"; readonly n: number };
type Term =
  | { readonly sign: 1 | -1; readonly flat: number }
  | {
      readonly sign: 1 | -1;
      readonly count: number;
      readonly sides: number;
      readonly keep: Keep | null;
    };

export type DiceSpec = { readonly text: string; readonly terms: readonly Term[] };
export type ParsedDice =
  | { readonly ok: true; readonly spec: DiceSpec }
  | { readonly ok: false; readonly error: string };

export type RolledTerm = {
  readonly sign: 1 | -1;
  readonly label: string;
  readonly kept: readonly number[];
  readonly dropped: readonly number[];
  readonly subtotal: number;
};
export type Roll = {
  readonly text: string;
  readonly total: number;
  readonly terms: readonly RolledTerm[];
};

const MAX_TERMS = 10;
const MAX_COUNT = 100;
const MAX_SIDES = 1000;
const MAX_DICE = 200;
const MAX_FLAT = 100_000;
const MAX_LENGTH = 100;

const MODE_SUFFIX = /\s*(disadvantage|dis|advantage|adv)$/i;
const DICE_TERM = /^(\d*)d(\d+|%)(?:(kh|kl|dh|dl)(\d*))?$/;

const fail = (error: string): ParsedDice => ({ ok: false, error });

function parseTerm(piece: string): Term | string {
  const sign = piece.startsWith("-") ? -1 : 1;
  const body = piece.replace(/^[+-]/, "");
  if (/^\d+$/.test(body)) {
    const flat = Number(body);
    return flat > MAX_FLAT ? `${body} is too big to add.` : { sign, flat };
  }
  const match = DICE_TERM.exec(body);
  if (!match) return `"${body}" isn't something I can roll. Try 2d6+3.`;
  const count = match[1] ? Number(match[1]) : 1;
  const sides = match[2] === "%" ? 100 : Number(match[2]);
  if (count < 1 || count > MAX_COUNT) return `Roll between 1 and ${MAX_COUNT} dice at a time.`;
  if (sides < 2 || sides > MAX_SIDES) return `Dice need between 2 and ${MAX_SIDES} sides.`;
  let keep: Keep | null = null;
  if (match[3]) {
    const kind = match[3] as Keep["kind"];
    const n = match[4] ? Number(match[4]) : 1;
    const most = kind[0] === "k" ? count : count - 1;
    if (n < 1 || n > most) return `"${body}" keeps or drops too many dice.`;
    keep = { kind, n };
  }
  return { sign, count, sides, keep };
}

function describe(terms: readonly Term[]): string {
  return terms
    .map((term, index) => {
      const sign = term.sign === -1 ? "-" : index === 0 ? "" : "+";
      if ("flat" in term) return `${sign}${term.flat}`;
      const sides = term.sides === 100 ? "%" : String(term.sides);
      return `${sign}${term.count}d${sides}${term.keep ? `${term.keep.kind}${term.keep.n}` : ""}`;
    })
    .join("");
}

/** Notation such as `2d6+3`, `4d6kh3`, `d%`, or `d20 advantage`. */
export function parseDice(input: string, mode: RollMode = "normal"): ParsedDice {
  let text = input.trim();
  if (!text) return fail("Say what to roll, such as 2d6+3.");
  if (text.length > MAX_LENGTH) return fail("That is too long to roll.");
  let chosen = mode;
  const suffix = MODE_SUFFIX.exec(text);
  if (suffix) {
    chosen = suffix[1]?.toLowerCase().startsWith("dis") ? "disadvantage" : "advantage";
    text = text.slice(0, suffix.index);
  }
  const compact = text.replace(/\s+/g, "").toLowerCase();
  const pieces = compact.match(/[+-]?[^+-]+/g);
  if (!pieces || pieces.join("") !== compact)
    return fail("That isn't something I can roll. Try 2d6+3.");
  if (pieces.length > MAX_TERMS) return fail(`Use at most ${MAX_TERMS} parts.`);

  const terms: Term[] = [];
  for (const piece of pieces) {
    const term = parseTerm(piece);
    if (typeof term === "string") return fail(term);
    terms.push(term);
  }
  const firstDie = terms.findIndex((term) => !("flat" in term));
  if (firstDie === -1) return fail("Add at least one die, such as 1d20.");

  if (chosen !== "normal") {
    const die = terms[firstDie];
    if (
      !die ||
      "flat" in die ||
      die.count !== 1 ||
      die.sides !== 20 ||
      die.keep ||
      die.sign !== 1
    ) {
      return fail("Advantage and disadvantage work with one d20.");
    }
    terms[firstDie] = {
      ...die,
      count: 2,
      keep: { kind: chosen === "advantage" ? "kh" : "kl", n: 1 },
    };
  }
  const dice = terms.reduce((sum, term) => sum + ("flat" in term ? 0 : term.count), 0);
  if (dice > MAX_DICE) return fail(`Roll at most ${MAX_DICE} dice at once.`);
  return { ok: true, spec: { text: describe(terms), terms } };
}

/** Uniform without modulo bias. */
export function secureRandomInt(below: number): number {
  const range = 0x1_0000_0000;
  const limit = range - (range % below);
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? range;
    if (value < limit) return value % below;
  }
}

function keptIndexes(rolls: readonly number[], keep: Keep): Set<number> {
  const byValue = rolls
    .map((_, index) => index)
    .sort((a, b) => (rolls[b] ?? 0) - (rolls[a] ?? 0) || a - b);
  const extreme = new Set((keep.kind.endsWith("h") ? byValue : byValue.reverse()).slice(0, keep.n));
  if (keep.kind.startsWith("k")) return extreme;
  return new Set(rolls.map((_, index) => index).filter((index) => !extreme.has(index)));
}

export function roll(spec: DiceSpec, random: RandomInt = secureRandomInt): Roll {
  const terms = spec.terms.map((term): RolledTerm => {
    if ("flat" in term) {
      return {
        sign: term.sign,
        label: String(term.flat),
        kept: [term.flat],
        dropped: [],
        subtotal: term.flat,
      };
    }
    const rolls = Array.from({ length: term.count }, () => random(term.sides) + 1);
    const keep = term.keep ? keptIndexes(rolls, term.keep) : null;
    const kept = rolls.filter((_, index) => !keep || keep.has(index));
    const dropped = rolls.filter((_, index) => keep && !keep.has(index));
    const sides = term.sides === 100 ? "%" : String(term.sides);
    return {
      sign: term.sign,
      label: `${term.count}d${sides}`,
      kept,
      dropped,
      subtotal: kept.reduce((sum, value) => sum + value, 0),
    };
  });
  const total = terms.reduce((sum, term) => sum + term.sign * term.subtotal, 0);
  return { text: spec.text, total, terms };
}

/** `4d6kh3: [5, 3, 6] dropped [1] = 14` */
export function describeRoll(result: Roll): string {
  const parts = result.terms.map((term, index) => {
    const sign = term.sign === -1 ? "- " : index === 0 ? "" : "+ ";
    const dice =
      term.label === String(term.subtotal) ? String(term.subtotal) : `[${term.kept.join(", ")}]`;
    const dropped = term.dropped.length > 0 ? ` dropped [${term.dropped.join(", ")}]` : "";
    return `${sign}${dice}${dropped}`;
  });
  return `${result.text}: ${parts.join(" ")} = ${result.total}`;
}
