import type { Lorebook, LorebookEntry } from "@thelazyinn/core";
import { matchesQuery } from "./logic";

export type EntryForm = {
  uid: string;
  name: string;
  content: string;
  keys: string[];
  isEnabled: boolean;
  isAlways: boolean;
  secondaryKeys: string[];
  isCaseSensitive: boolean;
  isPattern: boolean;
  priority: number;
  position: "" | "before_char" | "after_char";
  /** What the entry was loaded with: its id, rules and extras go back unchanged except for edits. */
  original: LorebookEntry;
};

export type LorebookForm = {
  name: string;
  description: string;
  isEnabled: boolean;
  isGlobal: boolean;
  scanDepth: string;
  tokenBudget: string;
  entries: EntryForm[];
  chatIds: string[];
  characterIds: string[];
  original: Lorebook | null;
};

let counter = 0;
export const newUid = (): string => {
  counter += 1;
  return `entry-${counter}`;
};

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function entryToForm(entry: LorebookEntry): EntryForm {
  const { rules } = entry;
  return {
    uid: newUid(),
    name: entry.name,
    content: entry.content,
    keys: entry.keys,
    isEnabled: entry.isEnabled,
    isAlways: rules.constant === true,
    secondaryKeys: texts(rules.secondaryKeys),
    isCaseSensitive: rules.caseSensitive === true,
    isPattern: rules.useRegex === true,
    priority: entry.priority,
    position:
      rules.position === "before_char" || rules.position === "after_char" ? rules.position : "",
    original: entry,
  };
}

export const emptyEntry = (): EntryForm =>
  entryToForm({
    name: "",
    content: "",
    keys: [],
    isEnabled: true,
    rules: {},
    priority: 0,
  });

/** Sets a rule when it matters and removes it when it was never set, so other rules stay as they were. */
function setRule(rules: Record<string, unknown>, key: string, value: unknown, isDefault: boolean) {
  if (isDefault && !(key in rules)) return;
  rules[key] = value;
}

export function formToEntry(form: EntryForm): LorebookEntry {
  const rules: Record<string, unknown> = { ...form.original.rules };
  setRule(rules, "constant", form.isAlways, !form.isAlways);
  setRule(rules, "secondaryKeys", form.secondaryKeys, form.secondaryKeys.length === 0);
  setRule(rules, "selective", form.secondaryKeys.length > 0, form.secondaryKeys.length === 0);
  setRule(rules, "caseSensitive", form.isCaseSensitive, !form.isCaseSensitive);
  setRule(rules, "useRegex", form.isPattern, !form.isPattern);
  if (form.position) rules.position = form.position;
  else if (typeof rules.position === "string") delete rules.position;
  const name = form.name.trim() || form.keys[0] || "Untitled entry";
  const entry: LorebookEntry = {
    name,
    content: form.content,
    keys: form.keys,
    isEnabled: form.isEnabled,
    rules,
    priority: form.priority,
  };
  if (form.original.id) entry.id = form.original.id;
  if (form.original.extras) entry.extras = form.original.extras;
  return entry;
}

export function lorebookToForm(book: Lorebook): LorebookForm {
  return {
    name: book.name,
    description: book.description,
    isEnabled: book.isEnabled,
    isGlobal: book.isGlobal,
    scanDepth: book.scanDepth === null ? "" : String(book.scanDepth),
    tokenBudget: book.tokenBudget === null ? "" : String(book.tokenBudget),
    entries: book.entries.map(entryToForm),
    chatIds: book.chatIds,
    characterIds: book.characterIds,
    original: book,
  };
}

export const emptyLorebook = (): LorebookForm => ({
  name: "",
  description: "",
  isEnabled: true,
  isGlobal: false,
  scanDepth: "",
  tokenBudget: "",
  entries: [],
  chatIds: [],
  characterIds: [],
  original: null,
});

const count = (text: string): number | null => {
  const number = Number.parseInt(text, 10);
  return Number.isFinite(number) && number > 0 ? number : null;
};

/** What `lorebooks.save` takes. Book-level settings the editor doesn't show are carried over. */
export function formToLorebook(form: LorebookForm, id?: string) {
  return {
    ...(id && { id }),
    name: form.name.trim(),
    description: form.description,
    isGlobal: form.isGlobal,
    isEnabled: form.isEnabled,
    scanDepth: count(form.scanDepth),
    tokenBudget: count(form.tokenBudget),
    recursiveScanning: form.original?.recursiveScanning ?? false,
    entries: form.entries.map(formToEntry),
  };
}

export const filterEntries = (entries: readonly EntryForm[], query: string): EntryForm[] =>
  entries.filter((entry) =>
    matchesQuery(
      query,
      entry.name,
      entry.keys.join(" "),
      entry.secondaryKeys.join(" "),
      entry.content,
    ),
  );
