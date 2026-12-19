/** Turns a question from sync into what a screen can show: a name, and each side in brief. */

import type { Question, RowValue } from "knapsync";
import { type MessagePart, type Store, searchTextOf } from "../db/store.js";
import { unpackDevice } from "./device.js";

export type ConflictSide = {
  at?: number;
  isDeleted: boolean;
  /** For stories: how many messages only this side has, or has differently. */
  messages?: number;
  /** The last of those messages, or the value of a setting. */
  text?: string;
};

export type Conflict = {
  item: string;
  revision: string;
  kind: string;
  id: string;
  title: string;
  /** False when this device has nothing at stake, and another one is to answer. */
  canAnswer: boolean;
  canAccept: boolean;
  canKeepBoth: boolean;
  devices: string[];
  mine: ConflictSide;
  theirs: ConflictSide;
};

const NAMES: Record<string, [table: string, column: string]> = {
  story: ["chats", "title"],
  character: ["characters", "name"],
  persona: ["personas", "name"],
  lorebook: ["lorebooks", "name"],
  preset: ["presets", "name"],
  presetDefaults: ["presets", "name"],
  look: ["themes", "name"],
  folder: ["folders", "name"],
  text: ["saved_texts", "name"],
  connection: ["connections", "name"],
  addon: ["addons", "name"],
};

const TEXT_LIMIT = 160;

const cut = (text: string) =>
  text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT).trimEnd()}…` : text;

/** Tables a setting's value can point into, by id. */
const POINTED_AT = ["personas", "presets", "connections", "characters", "folders"];

async function nameOf(store: Store, table: string, id: string): Promise<string | undefined> {
  const [row] = await store.all<{ name: string }>(`SELECT name FROM ${table} WHERE id = ?`, [id]);
  return row?.name;
}

/** A setting's value in words: a name where it holds an id, never the stored form. */
async function valueWords(store: Store, value: unknown): Promise<string> {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "string") {
    for (const table of POINTED_AT) {
      const name = await nameOf(store, table, value);
      if (name !== undefined) return name;
    }
    return value;
  }
  if (typeof value === "object" && "modelId" in value && "connectionId" in value) {
    const connection = await nameOf(store, "connections", String(value.connectionId));
    return connection ? `${value.modelId} at ${connection}` : String(value.modelId);
  }
  return JSON.stringify(value);
}

async function side(
  store: Store,
  kind: string,
  rows: RowValue[],
  at: number | undefined,
): Promise<ConflictSide> {
  const found: ConflictSide = { at, isDeleted: rows.length === 0 };
  if (kind === "story") {
    const messages = rows
      .filter((row) => row.table === "messages" && row.values.isDeleted !== 1)
      .sort((a, b) => Number(a.values.createdAt) - Number(b.values.createdAt));
    const last = messages.at(-1);
    found.messages = messages.length;
    if (last) {
      const parts = JSON.parse(String(last.values.partsJson)) as MessagePart[];
      found.text = cut(searchTextOf(parts));
    }
    // A change to the story's settings alone still leaves a side that isn't gone.
    found.isDeleted = false;
  } else if (rows[0]?.values.valueJson !== undefined) {
    const value = JSON.parse(String(rows[0].values.valueJson)) as unknown;
    found.text = cut(await valueWords(store, value));
  } else if (rows[0]?.values.text !== undefined) {
    found.text = cut(String(rows[0].values.text));
  }
  return found;
}

async function titleOf(store: Store, question: Question): Promise<string> {
  const { kind, id, mine, theirs } = question;
  const named = NAMES[kind];
  if (named) {
    const [table, column] = named;
    const [row] = await store.all<{ name: string }>(
      `SELECT ${column} AS name FROM ${table} WHERE id = ?`,
      [id],
    );
    if (row) return row.name;
    const other = [...mine, ...theirs].find((r) => typeof r.values[column] === "string");
    return String(other?.values[column] ?? "");
  }
  if (kind === "addonValue") {
    const [addonId = "", key = ""] = id.split("/");
    const [row] = await store.all<{ name: string }>("SELECT name FROM addons WHERE id = ?", [
      addonId,
    ]);
    return `${row?.name ?? addonId}: ${key}`;
  }
  // A setting, prompt or model: the screens have the words for these.
  return kind === "model" ? (id.split("/")[1] ?? id) : id;
}

export async function describeConflicts(store: Store, questions: Question[]): Promise<Conflict[]> {
  const found: Conflict[] = [];
  for (const question of questions) {
    const { item, revision, kind, id, canAnswer, canAccept, canKeepBoth, devices } = question;
    found.push({
      item,
      revision,
      kind,
      id,
      title: await titleOf(store, question),
      canAnswer,
      canAccept,
      canKeepBoth,
      devices: devices.map((device) => unpackDevice(device).name),
      mine: await side(store, kind, question.mine, question.mineAt),
      theirs: await side(store, kind, question.theirs, question.theirsAt),
    });
  }
  return found;
}
