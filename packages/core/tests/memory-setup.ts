import { expect } from "vitest";
import { Store } from "../src/db/store.js";
import type { Engine, EngineOptions } from "../src/index.js";
import { connected, tale } from "./engine-setup.js";

export const LIMIT = 8_000;

export type Said = { system: string; text: string };

/** What the pretend AI is asked, and answers as a memory writer would. */
export function writerOf(request: {
  body: { messages: { role: string; content: unknown }[] };
}): Said {
  const read = (content: unknown): string =>
    typeof content === "string"
      ? content
      : (content as { text?: string }[]).map((part) => part.text ?? "").join("");
  const { messages } = request.body;
  return { system: read(messages[0]?.content), text: read(messages.at(-1)?.content) };
}

/** Each message has one word of its own, so a fact can be traced to it. */
export const line = (n: number, more = "") =>
  `Marker${n} stands by the harbour wall number ${n}. ${more}${"The rain keeps falling. ".repeat(24)}`;

export function answerAs(said: Said, options: { broken?: boolean } = {}): string {
  if (options.broken) return "I can't put that in a list.";
  if (said.system.includes('"recap"')) {
    return JSON.stringify({ line: "They wait at the harbour.", recap: "A long wait in the rain." });
  }
  if (said.system.includes('"facts"')) {
    const facts = [...said.text.matchAll(/Marker(\d+) stands by the harbour wall/g)].map(
      ([, n]) => ({
        fact: `Marker${n} stands by the harbour wall number ${n}.`,
        about: `Marker${n}`,
        before: said.text.includes(`moved${n} `) ? "It stood elsewhere" : "",
        quote: "",
        find: [`beacon${n}`],
        grade: 2,
      }),
    );
    return JSON.stringify({ line: "Rain at the harbour.", facts });
  }
  if (said.system.includes('"scenes"')) return JSON.stringify({ scenes: [1], words: ["beacon1"] });
  if (said.system.includes("every pair number")) return "{}";
  return "Fine.";
}

export async function longStory(
  more: { helper?: boolean; accepted?: boolean } & Partial<EngineOptions> = {},
) {
  const { helper, accepted, ...engineOptions } = more;
  const s = await connected(undefined, engineOptions);
  const { engine, ai, connectionId } = s;
  ai.answerWith((request) => answerAs(writerOf(request)));
  await engine.request("settings.set", {
    ...(helper !== false && { helperModel: { connectionId, modelId: "test-model" } }),
    ...(accepted && { memoryCostAccepted: true }),
  });
  const chatId = await tale(engine, "Mara");
  await engine.request("chats.update", { id: chatId, memoryLimit: LIMIT });
  const store = new Store(s.platform.db, { now: () => Date.now() });
  return { ...s, chatId, store };
}

export const add = (engine: Engine, chatId: string, text: string) =>
  engine.request("turn.send", { chatId, text, noReply: true });

export async function fill(engine: Engine, chatId: string, from: number, to: number) {
  for (let n = from; n <= to; n += 1) await add(engine, chatId, line(n));
}

export const read = (engine: Engine, chatId: string) => engine.request("memory.read", { chatId });
export const settled = (engine: Engine, chatId: string) =>
  expect
    .poll(async () => (await read(engine, chatId)).state.kind, { timeout: 5_000, interval: 10 })
    .not.toBe("writing");

/** Waits for the chapters that a reply left to be written in the background. */
export async function remembered(engine: Engine, chatId: string, chapters = 1) {
  await expect
    .poll(async () => (await read(engine, chatId)).chapters.length, {
      timeout: 5_000,
      interval: 10,
    })
    .toBeGreaterThanOrEqual(chapters);
  await settled(engine, chatId);
  return read(engine, chatId);
}

export const sentOf = (request: { body: { messages: unknown } } | undefined) =>
  JSON.stringify(request?.body.messages);
export const isWriting = ({ system }: Said) => system.includes("JSON object");
export type Ai = Awaited<ReturnType<typeof longStory>>["ai"];
export const lastReply = (ai: Ai) =>
  sentOf(ai.requests.filter((one) => !isWriting(writerOf(one))).at(-1));

export async function ids(engine: Engine, chatId: string) {
  const { messages } = await engine.request("messages.page", { chatId, limit: 200 });
  return messages.map((one) => one.id);
}
