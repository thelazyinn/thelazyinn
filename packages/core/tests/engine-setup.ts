import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { afterEach, expect } from "vitest";
import {
  createEngine,
  type Engine,
  type EngineEvents,
  type EngineOptions,
  type StoredMessage,
} from "../src/index.js";
import { type FakeAi, fakeAi } from "./fake-ai.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export const PASSPHRASE = "lantern pier harbor";

export async function setup(
  dir = mkdtempSync(join(tmpdir(), "lazyinn-engine-")),
  given?: FakeAi,
  more: Partial<EngineOptions> = {},
) {
  const ai = given ?? (await fakeAi());
  if (!given) cleanups.push(() => ai.close());
  const platform = createNodePlatform(dir);
  cleanups.push(() => platform.close());
  const engine = createEngine({
    platform,
    appVersion: "test",
    pictures: { prepare: async (picture) => picture },
    syncPassphraseRounds: 1000,
    syncLocalConnections: true,
    ...more,
  });
  const events: { name: string; data: unknown }[] = [];
  for (const name of ["turn", "reply", "draft", "notice", "addon"] as const) {
    engine.on(name, (data) => events.push({ name, data }));
  }
  expect((await engine.request("app.start")).status).toBe("ready");
  return { ai, engine, events, dir, platform };
}

export async function connected(dir?: string, more?: Partial<EngineOptions>) {
  const s = await setup(dir, undefined, more);
  const { id: connectionId } = await s.engine.request("connections.save", {
    name: "Test service",
    protocol: "openai-completions",
    baseUrl: s.ai.url,
    usesKey: true,
    key: "secret-key",
  });
  await s.engine.request("connections.test", { id: connectionId });
  await s.engine.request("settings.set", {
    mainModel: { connectionId, modelId: "test-model" },
    autoTitles: false,
    setUpStories: false,
    checkCards: false,
  });
  return { ...s, connectionId };
}

export const person = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  nickname: "",
  description: `${name} is a regular.`,
  personality: "",
  scenario: "",
  greetings: [] as string[],
  exampleDialogue: "",
  systemPrompt: "",
  postHistoryInstructions: "",
  creatorNotes: "",
  tags: [] as string[],
  looks: "",
  ...more,
});

export async function tale(engine: Engine, ...names: string[]) {
  const characterIds: string[] = [];
  for (const name of names) {
    const greetings = [`Welcome, {{user}}. I'm {{char}}.`, "Another start."];
    const { id } = await engine.request("characters.save", person(name, { greetings }));
    characterIds.push(id);
  }
  const { id } = await engine.request("chats.create", { characterIds });
  return id;
}

type Ended = EngineEvents["turn"];
export const ended = (engine: Engine, chatId: string) =>
  new Promise<Ended>((resolve) => {
    const off = engine.on("turn", (turn) => {
      if (turn.chatId !== chatId || turn.stage !== "ended") return;
      off();
      resolve(turn);
    });
  });
export const words = (message: StoredMessage | undefined) =>
  (message?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");

export async function say(engine: Engine, chatId: string, text: string, speakerId?: string) {
  const done = ended(engine, chatId);
  await engine.request("turn.send", { chatId, text, speakerId });
  return done;
}
