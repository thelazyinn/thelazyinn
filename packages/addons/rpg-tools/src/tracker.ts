export const STATE_VERSION = 2;

export type Meter = { name: string; value: number; max: number | null };
export type Fact = { label: string; text: string };
export type Item = { name: string; count: number };
export type Character = { name: string; meters: Meter[]; facts: Fact[]; items: Item[] };
export type Trackers = { version: 2; characters: Character[] };
export type SharedHp = { [character: string]: { value: number; max: number | null } };

export type Change =
  | {
      readonly ok: true;
      readonly trackers: Trackers;
      readonly text: string;
      readonly character: Character;
    }
  | { readonly ok: false; readonly error: string };

const MAX_CHARACTERS = 20;
const MAX_ENTRIES = 40;
const MAX_NAME = 40;
const MAX_TEXT = 200;
const MAX_NUMBER = 1_000_000_000;

export const emptyTrackers = (): Trackers => ({ version: STATE_VERSION, characters: [] });

export function isEmpty(trackers: Trackers): boolean {
  return trackers.characters.length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_NUMBER;

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord).slice(0, MAX_ENTRIES) : [];
}

/** Keeps only the parts of saved state that have the right shape. */
export function parseTrackers(raw: unknown): Trackers {
  if (!isRecord(raw) || !Array.isArray(raw.characters)) return emptyTrackers();
  const characters: Character[] = [];
  for (const entry of raw.characters.filter(isRecord).slice(0, MAX_CHARACTERS)) {
    const name = cleanText(entry.name, MAX_NAME);
    if (!name) continue;
    const meters: Meter[] = [];
    for (const m of list(entry.meters)) {
      const meterName = cleanText(m.name, MAX_NAME);
      if (!meterName || !isAmount(m.value)) continue;
      const max = isAmount(m.max) ? m.max : null;
      meters.push({ name: meterName, value: m.value, max });
    }
    const facts: Fact[] = [];
    for (const f of list(entry.facts)) {
      const label = cleanText(f.label, MAX_NAME);
      const text = cleanText(f.text, MAX_TEXT);
      if (label && text) facts.push({ label, text });
    }
    const items: Item[] = [];
    for (const i of list(entry.items)) {
      const itemName = cleanText(i.name, MAX_NAME);
      if (itemName && isAmount(i.count) && Number.isInteger(i.count) && i.count > 0) {
        items.push({ name: itemName, count: i.count });
      }
    }
    characters.push({ name, meters, facts, items });
  }
  return { version: STATE_VERSION, characters };
}

/** Migrates v1 saved tracker state to v2, normalizing fields safely. */
export function upgradeTrackers(raw: unknown, _oldVersion: number): Trackers {
  return parseTrackers(raw);
}

/** Summarizes each tracked character's HP meter for sharing across add-ons. */
export function sharedHp(trackers: Trackers): SharedHp {
  const out: SharedHp = {};
  for (const character of trackers.characters) {
    const hp = character.meters.find((m) => same(m.name, "HP"));
    if (hp) out[character.name] = { value: hp.value, max: hp.max };
  }
  return out;
}

/** Validates and applies an external change request to shared HP state. */
export function applySharedHpChange(
  trackers: Trackers,
  wanted: unknown,
  names: readonly string[],
): Change | null {
  const defaultTarget = (): string =>
    trackers.characters.find((c) => c.meters.some((m) => same(m.name, "HP")))?.name ??
    trackers.characters[0]?.name ??
    names[0] ??
    "";

  if (typeof wanted === "number") {
    const who = defaultTarget();
    if (!who || !isAmount(wanted)) return null;
    const change = setMeter(trackers, who, "HP", { value: wanted });
    return change.ok ? change : null;
  }
  if (!isRecord(wanted)) return null;

  if ("character" in wanted || "delta" in wanted || "value" in wanted || "max" in wanted) {
    const who =
      typeof wanted.character === "string" && cleanText(wanted.character, MAX_NAME)
        ? cleanText(wanted.character, MAX_NAME)
        : defaultTarget();
    if (!who) return null;
    const delta = wanted.delta;
    const value = wanted.value;
    const max = wanted.max;
    if (value !== undefined && !isAmount(value)) return null;
    if (max !== undefined && (!isAmount(max) || max < 0)) return null;
    if (delta !== undefined && !isAmount(delta)) return null;
    if (value === undefined && max === undefined && delta === undefined) return null;

    let change: Change | null = null;
    if (value !== undefined || max !== undefined) {
      change = setMeter(trackers, who, "HP", {
        ...(value === undefined ? {} : { value }),
        ...(max === undefined ? {} : { max }),
      });
    }
    if (delta !== undefined && (change === null || change.ok)) {
      change = addToMeter(change?.ok ? change.trackers : trackers, who, "HP", delta);
    }
    return change?.ok ? change : null;
  }

  let current = trackers;
  let last: Change | null = null;
  for (const [rawWho, spec] of Object.entries(wanted)) {
    const who = cleanText(rawWho, MAX_NAME);
    if (!who) return null;
    if (typeof spec === "number") {
      if (!isAmount(spec)) return null;
      const change = setMeter(current, who, "HP", { value: spec });
      if (!change.ok) return null;
      current = change.trackers;
      last = change;
      continue;
    }
    if (!isRecord(spec)) return null;
    const change = applySharedHpChange(current, { character: who, ...spec }, names);
    if (!change?.ok) return null;
    current = change.trackers;
    last = change;
  }
  return last;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const clamp = (value: number, max: number | null): number =>
  max === null ? value : Math.min(Math.max(value, 0), max);

function edit(
  trackers: Trackers,
  who: string,
  change: (character: Character) => string | { error: string },
): Change {
  const name = cleanText(who, MAX_NAME);
  if (!name) return { ok: false, error: "Say which character this is for." };
  const next = structuredClone(trackers);
  let character = next.characters.find((c) => same(c.name, name));
  if (!character) {
    if (next.characters.length >= MAX_CHARACTERS) {
      return { ok: false, error: `Only ${MAX_CHARACTERS} characters can be tracked.` };
    }
    character = { name, meters: [], facts: [], items: [] };
    next.characters.push(character);
  }
  const result = change(character);
  if (typeof result !== "string") return { ok: false, error: result.error };
  next.characters = next.characters.filter(
    (c) => c.meters.length + c.facts.length + c.items.length > 0,
  );
  return { ok: true, trackers: next, text: result, character };
}

export const formatMeter = (meter: Meter): string =>
  `${meter.name} ${meter.value}${meter.max === null ? "" : `/${meter.max}`}`;

export function setMeter(
  trackers: Trackers,
  who: string,
  meterName: string,
  change: { value?: number; max?: number },
): Change {
  const label = cleanText(meterName, MAX_NAME);
  if (!label) return { ok: false, error: "Say which meter, such as HP." };
  if (
    (change.value !== undefined && !isAmount(change.value)) ||
    (change.max !== undefined && (!isAmount(change.max) || change.max < 0))
  ) {
    return { ok: false, error: "Those numbers are not usable." };
  }
  if (change.value === undefined && change.max === undefined) {
    return { ok: false, error: "Give a new value or a new maximum." };
  }
  return edit(trackers, who, (character) => {
    let meter = character.meters.find((m) => same(m.name, label));
    if (!meter) {
      if (character.meters.length >= MAX_ENTRIES)
        return { error: "That character has too many meters." };
      meter = { name: label, value: 0, max: null };
      character.meters.push(meter);
      if (change.value === undefined) meter.value = change.max ?? 0;
    }
    if (change.max !== undefined) meter.max = change.max;
    if (change.value !== undefined) meter.value = change.value;
    meter.value = clamp(meter.value, meter.max);
    return `${character.name}: ${formatMeter(meter)}`;
  });
}

export function addToMeter(
  trackers: Trackers,
  who: string,
  meterName: string,
  delta: number,
): Change {
  if (!isAmount(delta)) return { ok: false, error: "That number is not usable." };
  const label = cleanText(meterName, MAX_NAME);
  if (!label) return { ok: false, error: "Say which meter, such as HP." };
  return edit(trackers, who, (character) => {
    let meter = character.meters.find((m) => same(m.name, label));
    if (!meter) {
      if (character.meters.length >= MAX_ENTRIES)
        return { error: "That character has too many meters." };
      meter = { name: label, value: 0, max: null };
      character.meters.push(meter);
    }
    meter.value = clamp(meter.value + delta, meter.max);
    return `${character.name}: ${formatMeter(meter)} (${delta >= 0 ? "+" : ""}${delta})`;
  });
}

export function setFact(trackers: Trackers, who: string, factLabel: string, value: string): Change {
  const label = cleanText(factLabel, MAX_NAME);
  if (!label) return { ok: false, error: "Say what the note is about, such as Mood." };
  const text = cleanText(value, MAX_TEXT);
  return edit(trackers, who, (character) => {
    const at = character.facts.findIndex((f) => same(f.label, label));
    if (!text) {
      if (at !== -1) character.facts.splice(at, 1);
      return `${character.name}: removed ${label}`;
    }
    const existing = character.facts[at];
    if (existing) existing.text = text;
    else if (character.facts.length >= MAX_ENTRIES)
      return { error: "That character has too many notes." };
    else character.facts.push({ label, text });
    return `${character.name}: ${label} is ${text}`;
  });
}

export function changeItem(
  trackers: Trackers,
  who: string,
  itemName: string,
  delta: number,
): Change {
  const name = cleanText(itemName, MAX_NAME);
  if (!name) return { ok: false, error: "Say which item." };
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 999) {
    return { ok: false, error: "Use a whole number of items, from 1 to 999." };
  }
  return edit(trackers, who, (character) => {
    const at = character.items.findIndex((i) => same(i.name, name));
    const have = character.items[at]?.count ?? 0;
    if (have + delta < 0) {
      return { error: `${character.name} only has ${have} ${name}.` };
    }
    if (at === -1) {
      if (character.items.length >= MAX_ENTRIES)
        return { error: "That character carries too many kinds of things." };
      character.items.push({ name, count: delta });
    } else if (have + delta === 0) {
      character.items.splice(at, 1);
    } else {
      const item = character.items[at];
      if (item) item.count = have + delta;
    }
    const now = have + delta;
    return `${character.name}: ${delta > 0 ? "+" : ""}${delta} ${name} (now ${now})`;
  });
}

export function removeCharacter(trackers: Trackers, who: string): Trackers {
  return {
    version: STATE_VERSION,
    characters: trackers.characters.filter((c) => !same(c.name, who)),
  };
}

/** One short line per character, for the AI. */
export function summarize(trackers: Trackers): string {
  return trackers.characters
    .map((character) => {
      const parts: string[] = [];
      if (character.meters.length > 0) parts.push(character.meters.map(formatMeter).join(", "));
      for (const fact of character.facts) parts.push(`${fact.label}: ${fact.text}`);
      if (character.items.length > 0) {
        const items = character.items.map((i) => (i.count === 1 ? i.name : `${i.count} ${i.name}`));
        parts.push(`carrying ${items.join(", ")}`);
      }
      return `${character.name}: ${parts.join("; ")}`;
    })
    .join("\n");
}
