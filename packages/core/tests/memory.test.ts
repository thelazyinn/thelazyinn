import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/db/store.js";
import { estimateTokens } from "../src/engine/prompt.js";
import type { Engine } from "../src/index.js";
import { chaptersOn } from "../src/memory/chapters.js";
import type { Fact, KnownFact, KnownStory } from "../src/memory/facts.js";
import { alwaysSent, broughtForward, rank, searchWords } from "../src/memory/recall.js";
import { lanes, mergeFacts, readFactAnswer, sourceOf } from "../src/memory/writer.js";
import { connected, ended, say, setup, tale, words } from "./engine-setup.js";
import { catchUp, two } from "./sync-setup.js";

const LIMIT = 8_000;

type Said = { system: string; text: string };

/** What the pretend AI is asked, and answers as a memory writer would. */
function writerOf(request: { body: { messages: { role: string; content: unknown }[] } }): Said {
  const read = (content: unknown): string =>
    typeof content === "string"
      ? content
      : (content as { text?: string }[]).map((part) => part.text ?? "").join("");
  const { messages } = request.body;
  return { system: read(messages[0]?.content), text: read(messages.at(-1)?.content) };
}

/** Each message has one word of its own, so a fact can be traced to it. */
const line = (n: number, more = "") =>
  `Marker${n} stands by the harbour wall number ${n}. ${more}${"The rain keeps falling. ".repeat(24)}`;

function answerAs(said: Said, options: { broken?: boolean } = {}): string {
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

async function longStory(more: { helper?: boolean; accepted?: boolean } = {}) {
  const s = await connected();
  const { engine, ai, connectionId } = s;
  ai.answerWith((request) => answerAs(writerOf(request)));
  await engine.request("settings.set", {
    ...(more.helper !== false && { helperModel: { connectionId, modelId: "test-model" } }),
    ...(more.accepted && { memoryCostAccepted: true }),
  });
  const chatId = await tale(engine, "Mara");
  await engine.request("chats.update", { id: chatId, memoryLimit: LIMIT });
  const store = new Store(s.platform.db, { now: () => Date.now() });
  return { ...s, chatId, store };
}

const add = (engine: Engine, chatId: string, text: string) =>
  engine.request("turn.send", { chatId, text, noReply: true });

async function fill(engine: Engine, chatId: string, from: number, to: number) {
  for (let n = from; n <= to; n += 1) await add(engine, chatId, line(n));
}

const read = (engine: Engine, chatId: string) => engine.request("memory.read", { chatId });
const settled = (engine: Engine, chatId: string) =>
  expect
    .poll(async () => (await read(engine, chatId)).state.kind, { timeout: 5_000 })
    .not.toBe("writing");
/** Waits for the chapters that a reply left to be written in the background. */
async function remembered(engine: Engine, chatId: string, chapters = 1) {
  await expect
    .poll(async () => (await read(engine, chatId)).chapters.length, { timeout: 5_000 })
    .toBeGreaterThanOrEqual(chapters);
  await settled(engine, chatId);
  return read(engine, chatId);
}

const row = (id: string, isDeleted = 0) => ({ id, isDeleted });
const chapter = (id: string, firstMessageId: string, lastMessageId: string) => ({
  id,
  firstMessageId,
  lastMessageId,
  line: "",
  recap: "",
  scenes: [],
  sourceHash: "",
});
const used = (...args: Parameters<typeof chaptersOn>) => {
  const { used: list, end } = chaptersOn(...args);
  return [list.map((one) => one.chapter.id).join(""), end];
};

describe("which chapters count", () => {
  const path = ["1", "2", "3", "4", "5", "6"].map((id) => row(id));

  it("follows them from the first message, and leaves out other branches", () => {
    const list = [chapter("a", "1", "2"), chapter("b", "3", "4"), chapter("x", "3", "9")];
    expect(used(path, list, null)).toEqual(["ab", 4]);
    expect(used(path.slice(0, 3), list, null)).toEqual(["a", 2]);
  });

  it("takes the lower id of two over the same messages, and stops at a gap", () => {
    const list = [chapter("c", "1", "3"), chapter("b", "1", "2"), chapter("d", "4", "5")];
    expect(used(path, list, null)).toEqual(["b", 2]);
  });

  it("isn't stopped by deleted messages between chapters", () => {
    const holed = path.map((one) => (one.id === "3" ? row("3", 1) : one));
    expect(used(holed, [chapter("a", "1", "2"), chapter("b", "4", "5")], null)).toEqual(["ab", 5]);
  });

  it("remembers nothing from before the person's start", () => {
    const list = [chapter("a", "1", "2"), chapter("b", "3", "4")];
    expect(used(path, list, "3")).toEqual(["b", 4]);
    expect(used(path, list, "5")).toEqual(["", 4]);
    expect(used(path, list, "4")).toEqual(["", 3]);
    expect(used(path, [chapter("e", "5", "6")], "5")).toEqual(["e", 6]);
  });
});

const known = (id: string, more: Partial<KnownFact>): KnownFact => ({
  id,
  chapterId: "c",
  messageId: "1",
  sortOrder: 0,
  about: "",
  fact: "",
  quote: "",
  passage: "",
  was: "",
  find: [],
  replaces: [],
  grade: 2,
  isPinned: false,
  isEdited: false,
  isDeleted: false,
  fromChatId: null,
  fromFactId: null,
  createdAt: 0,
  at: 0,
  scene: null,
  who: "",
  replacedBy: null,
  ...more,
});

describe("reading what a model says", () => {
  it("keeps the whole facts of an answer that was cut off", () => {
    const said =
      '```json\n{"line":"A \\"quiet\\" night","facts":[{"fact":"One.","grade":3},{"fact":"Tw';
    expect(readFactAnswer(said)).toMatchObject({
      line: 'A "quiet" night',
      facts: [{ fact: "One.", grade: 3 }],
    });
    expect(readFactAnswer("Sorry, no.")).toBeUndefined();
    expect(readFactAnswer('{"line":"Nothing","facts":[]}')?.facts).toEqual([]);
  });

  it("finds the sentence a fact came from, also in Japanese", () => {
    const rows = [
      { id: "1", isDeleted: 0, role: "user", who: "Alex", text: "Hello.  How are you?" },
      {
        id: "2",
        isDeleted: 0,
        role: "user",
        who: "Mira",
        text: "It rains.\nThe silver key hangs here.",
      },
      { id: "3", isDeleted: 0, role: "user", who: "Mira", text: "雨だ。銀の鍵は時計の裏にある。" },
    ];
    expect(sourceOf(rows, { fact: "Mira's silver key hangs there", quote: "" })?.messageId).toBe(
      "2",
    );
    const japanese = sourceOf(rows, { fact: "銀の鍵は時計の裏にある", quote: "" });
    expect(rows[2]?.text).toContain(japanese?.passage);
  });

  it("searches any language, and ranks rare words higher", () => {
    expect(searchWords("Where did you leave the lantern?")).toEqual(["leave", "lantern"]);
    expect(searchWords("鍵はどこ")).toContain("鍵は");
    const scores = rank(
      ["a lantern and rain", "rain", "rain again", "dry", "dust"],
      ["lantern", "rain"],
    );
    expect([...scores.keys()][0]).toBe(0);
  });

  it("doesn't bring back what the person deleted under another name", () => {
    const store = { id: () => "new", now: () => 1 } as unknown as Store;
    const base = { messageId: "1", quote: "", was: "", find: [], grade: 2 as const };
    const old = (id: string, more: Partial<Fact>): Fact => ({
      ...base,
      id,
      chapterId: "c",
      sortOrder: 0,
      about: "Mira",
      fact: "",
      passage: "Mira hid the key and burned the map.",
      replaces: [],
      isPinned: false,
      isEdited: false,
      isDeleted: false,
      fromChatId: null,
      fromFactId: null,
      createdAt: 0,
      ...more,
    });
    const passage = "Mira hid the key and burned the map.";
    const written = {
      rows: [{ id: "1", isDeleted: 0, role: "user", who: "Mira", text: passage }],
      line: "",
      recap: "",
      scenes: [],
      sourceHash: "",
      facts: [
        { ...base, about: "the key", fact: "Mira hid the silver key", passage },
        { ...base, about: "the map", fact: "Mira burned the old map", passage },
      ],
    };
    const { facts } = mergeFacts(
      store,
      "c",
      written,
      [old("map", { fact: "Mira burned the old map" })],
      [old("own-key", { chapterId: null, isDeleted: true, find: ["silver"] })],
    );
    expect(facts.map(({ id }) => id)).toEqual(["map"]);
  });

  it("finds what the end of a long message asks for, and what the helper suggests", () => {
    const names = Array.from(
      { length: 90 },
      (_, i) => `wanderer${"abcdefghi"[i % 9]}${"jklmnopqrs"[Math.floor(i / 9)]}`,
    );
    const story = {
      facts: [
        known("a", { fact: "The password is swordfish." }),
        ...["b", "c", "d"].map((id) => known(id, { fact: id })),
      ],
    } as unknown as KnownStory;
    const long = searchWords(`${names.join(" ")} and what was the password?`);
    expect(broughtForward(story, long, [], 500)).toContain("swordfish");
    const other = searchWords(names.join(" "));
    expect(broughtForward(story, [...other, "swordfish"], [], 500)).toContain("swordfish");
  });

  it("never fills more than its room, however many names there are", () => {
    const facts = Array.from({ length: 230 }, (_, i) =>
      known(String(i), { fact: "x", about: `${i} `.padEnd(80, "a") }),
    );
    const { text } = alwaysSent({ facts, chapters: [] } as unknown as KnownStory, 1_000);
    expect(estimateTokens(text)).toBeLessThanOrEqual(1_000);
    expect(estimateTokens(text)).toBeGreaterThan(700);
  });

  it("brings what is true now along with something old, through every change between", () => {
    const facts = [
      known("a", { fact: "Mira owns the lantern", replacedBy: "b" }),
      known("b", { fact: "Oren owns it", replacedBy: "c" }),
      known("c", { fact: "Seth owns it" }),
    ];
    const story = { facts } as unknown as KnownStory;
    expect(broughtForward(story, ["mira"], [], 500)).toContain("Seth owns it");
  });

  it("finds the source of a fact with only short words, and invents none", () => {
    const row = (id: string, text: string) => ({ id, isDeleted: 0, role: "user", who: "", text });
    const rows = [row("1", "Hi."), row("2", "Bob is ill.")];
    expect(sourceOf(rows, { fact: "Bob is ill.", quote: "" })).toMatchObject({ messageId: "2" });
    expect(sourceOf(rows, { fact: "Zed ran.", quote: "" })?.passage ?? "").toBe("");
  });

  it("never runs more side by side than it may", async () => {
    const lane = lanes(2);
    let running = 0;
    let most = 0;
    const work = () =>
      lane(async () => {
        running += 1;
        most = Math.max(most, running);
        await Promise.resolve();
        running -= 1;
      });
    await Promise.all(Array.from({ length: 9 }, work));
    expect(most).toBe(2);
  });
});

describe("a story that no longer fits", () => {
  it("goes on by itself, and sends what it remembers in place of the oldest messages", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Where is beacon7?")).toMatchObject({ status: "complete" });
    const memory = await remembered(engine, chatId);
    expect(memory.facts.length).toBeGreaterThan(20);

    expect(await say(engine, chatId, "And beacon5?")).toMatchObject({ status: "complete" });
    const reply = ai.requests
      .map(writerOf)
      .filter(({ system }) => !system.includes("JSON object"))
      .at(-1);
    const all = JSON.stringify(ai.requests.at(-1)?.body.messages) + reply?.text;
    expect(all).toContain("They wait at the harbour.");
    expect(reply?.text).toContain("What is remembered about this");
    expect(reply?.text).toContain("Marker5 stands by");
    // The person's own words come last, after what is remembered.
    expect(reply?.text.indexOf("Marker5")).toBeLessThan(reply?.text.indexOf("And beacon5?") ?? 0);
    const measured = await engine.request("memory.measure", { chatId });
    expect(measured.isOverLimit).toBe(false);
    expect(measured.parts.memory).toBeGreaterThan(0);
  });

  it("follows branches: another version of an old message has its own memory", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const before = await remembered(engine, chatId);
    const { messages } = await engine.request("messages.page", { chatId, limit: 200 });
    const early = messages[3];
    if (!early) throw new Error("No message");
    await engine.request("turn.send", {
      chatId,
      text: "Elsewhere",
      replaces: early.id,
      noReply: true,
    });
    expect((await read(engine, chatId)).chapters).toEqual([]);
    await engine.request("messages.select", { chatId, messageId: early.id });
    expect((await read(engine, chatId)).facts).toHaveLength(before.facts.length);
  });

  it("hides what came from a changed message at once, and writes that chapter again", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const before = await remembered(engine, chatId);
    const fact = (n: number, memory = before) =>
      memory.facts.find((one) => one.about === `Marker${n}`);
    const [second, third, fourth] = [fact(2), fact(3), fact(4)];
    if (!second || !third || !fourth) throw new Error("No facts");
    await engine.request("memory.delete", { chatId, id: third.id });
    const own = { chatId, id: fourth.id, fact: "Marker4 is Mara's." };
    const { id } = await engine.request("memory.save", own);
    await engine.request("messages.edit", {
      chatId,
      messageId: second.messageId ?? "",
      text: line(777),
    });
    const hidden = await read(engine, chatId);
    expect(fact(2, hidden)).toBeUndefined();
    expect(hidden.chapters[0]?.isStale).toBe(true);

    await say(engine, chatId, "Go on.");
    await expect
      .poll(async () => fact(777, await read(engine, chatId))?.fact, { timeout: 5_000 })
      .toContain("number 777");
    const after = await read(engine, chatId);
    expect(fact(3, after)).toBeUndefined();
    expect(fact(4, after)).toMatchObject({ fact: "Marker4 is Mara's.", id });
    expect(fact(5, after)?.id).toBe(fact(5)?.id);
    expect(after.facts.filter((one) => one.about === "Marker5")).toHaveLength(1);
  });

  it("copies its memory along with the story", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const before = await remembered(engine, chatId);
    const { messages } = await engine.request("messages.page", { chatId, limit: 200 });
    const { id } = await engine.request("chats.fork", {
      chatId,
      messageId: messages.at(-1)?.id ?? "",
    });
    await engine.request("chats.delete", { ids: [chatId] });
    const copy = await read(engine, id);
    expect(copy.facts.map((one) => one.fact)).toEqual(before.facts.map((one) => one.fact));
    expect(copy.chapters.map((one) => one.isStale)).toEqual(before.chapters.map(() => false));
    const first = await engine.request("chats.fork", {
      chatId: id,
      messageId:
        (await engine.request("messages.page", { chatId: id, limit: 200 })).messages[2]?.id ?? "",
    });
    expect(await read(engine, first.id)).toMatchObject({ chapters: [], facts: [] });
  });

  it("stops at the limit as before when memory is off", async () => {
    const { engine, ai, chatId } = await longStory();
    await engine.request("chats.update", { id: chatId, own: { rememberStories: false } });
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "STORY_TOO_LARGE" } });
    expect(ai.requests).toHaveLength(0);
  });
});

describe("when memory can't be written", () => {
  it("asks before the story's own model does it, and goes on after a yes", async () => {
    const { engine, ai, chatId } = await longStory({ helper: false });
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    expect(ai.requests).toHaveLength(0);
    expect((await read(engine, chatId)).state).toMatchObject({ kind: "asks", costUsd: null });
    await engine.request("settings.set", { memoryCostAccepted: true });
    await engine.request("memory.retry", { chatId });
    await remembered(engine, chatId);
    const done = ended(engine, chatId);
    await engine.request("turn.reply", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
  });

  it("says so after two broken answers, saves nothing, and can try again", async () => {
    const { engine, ai, chatId, store } = await longStory();
    ai.answerWith((request) => answerAs(writerOf(request), { broken: true }));
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "BAD_ANSWER" } });
    expect((await read(engine, chatId)).state).toMatchObject({
      kind: "failed",
      canUseStoryModel: true,
    });
    expect(await store.all("SELECT id FROM story_chapters")).toEqual([]);
    ai.answerWith((request) => answerAs(writerOf(request)));
    await engine.request("memory.retry", { chatId });
    await remembered(engine, chatId);
  });

  it("can be stopped while a reply waits for it", async () => {
    const { engine, ai, chatId } = await longStory();
    ai.answerWith(() => ({ text: ["{"], hold: true }));
    await fill(engine, chatId, 1, 60);
    const asked = ai.nextRequest();
    const done = say(engine, chatId, "Now.");
    await asked;
    await engine.request("turn.stop", { chatId });
    expect(await done).toMatchObject({ status: "stopped" });
    await engine.request("chats.delete", { ids: [chatId] });
    expect((await engine.request("chats.list", {})).chats).toEqual([]);
  });

  it("answers without the search when that is slow", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 90);
    await say(engine, chatId, "Now.");
    await remembered(engine, chatId);
    ai.answerWith((request) => {
      const said = writerOf(request);
      return said.system.includes('"scenes"') ? { text: ["{"], hold: true } : answerAs(said);
    });
    expect(await say(engine, chatId, "Where is beacon3?")).toMatchObject({ status: "complete" });
    expect(ai.requests.map(writerOf).some(({ system }) => system.includes('"scenes"'))).toBe(true);
    ai.letGo();
  });
});

describe("other ways to write", () => {
  it("gives Write as me the memory too, and doesn't search for a short one", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    const done = ended(engine, chatId);
    await engine.request("turn.writeAsMe", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
    const sent = JSON.stringify(ai.requests.at(-1)?.body.messages);
    expect(sent).toContain("They wait at the harbour.");
    expect(sent).toContain("What is remembered about this");
  });
});

describe("what the person changes", () => {
  it("writes, pins and deletes memories by hand, and always sends them", async () => {
    const { engine, ai, chatId } = await longStory();
    const { id } = await engine.request("memory.save", { chatId, fact: "Mara hates  fish." });
    await engine.request("memory.pin", { chatId, id, isPinned: true });
    expect((await read(engine, chatId)).facts).toMatchObject([
      { fact: "Mara hates fish.", isPinned: true },
    ]);
    await say(engine, chatId, "Dinner?");
    expect(JSON.stringify(ai.requests[0]?.body.messages)).toContain("Mara hates fish.");
    await engine.request("memory.delete", { chatId, id });
    expect((await read(engine, chatId)).facts).toEqual([]);
    await expect(engine.request("memory.delete", { chatId, id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(words((await engine.request("messages.page", { chatId })).messages.at(-1))).toBe(
      "Fine.",
    );
  });
});

const sentOf = (request: { body: { messages: unknown } } | undefined) =>
  JSON.stringify(request?.body.messages);
const isWriting = ({ system }: Said) => system.includes("JSON object");
type Ai = Awaited<ReturnType<typeof longStory>>["ai"];
const lastReply = (ai: Ai) => sentOf(ai.requests.filter((one) => !isWriting(writerOf(one))).at(-1));

async function ids(engine: Engine, chatId: string) {
  const { messages } = await engine.request("messages.page", { chatId, limit: 200 });
  return messages.map((one) => one.id);
}

describe("nothing is lost or spent for nothing", () => {
  it("sends or remembers everything after a start set inside a chapter", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const from = facts.find((one) => one.about === "Marker5")?.messageId ?? "";
    await engine.request("memory.setStart", { chatId, messageId: from });
    const missing = async (last: number) => {
      expect(await say(engine, chatId, "Go on.")).toMatchObject({ status: "complete" });
      const sent = lastReply(ai) ?? "";
      expect(sent).not.toContain("Marker4 ");
      await settled(engine, chatId);
      const memory = await read(engine, chatId);
      const isThere = (n: number) =>
        sent.includes(`Marker${n} `) || memory.facts.some((one) => one.about === `Marker${n}`);
      return Array.from({ length: last - 4 }, (_, i) => i + 5).filter((n) => !isThere(n));
    };
    expect(await missing(60)).toEqual([]);
    await fill(engine, chatId, 61, 120);
    expect(await missing(120)).toEqual([]);
    const memory = await read(engine, chatId);
    expect(memory.chapters[0]?.firstMessageId).toBe(from);
    expect(memory.facts.some((one) => one.about === "Marker4")).toBe(false);
  });

  it("writes an outdated chapter again before the next reply", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const messageId = facts.find((one) => one.about === "Marker3")?.messageId ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: line(333) });
    expect(await say(engine, chatId, "Go on.")).toMatchObject({ status: "complete" });
    expect(lastReply(ai)).toContain("They wait at the harbour.");
    expect(lastReply(ai)).toContain("Marker333 ");
  });

  it("still answers when an outdated chapter can't be written, and says so", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    ai.answerWith((request) => {
      const said = writerOf(request);
      return answerAs(said, { broken: isWriting(said) });
    });
    const messageId = facts.find((one) => one.about === "Marker3")?.messageId ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: line(333) });
    expect(await say(engine, chatId, "Go on.")).toMatchObject({ status: "complete" });
    expect((await read(engine, chatId)).state.kind).toBe("failed");
    expect((await engine.request("memory.measure", { chatId })).isNearLimit).toBe(true);
    const asked = ai.requests.length;
    expect(await say(engine, chatId, "And on.")).toMatchObject({ status: "complete" });
    expect(ai.requests).toHaveLength(asked + 1);
  });

  it("stops the other requests when the story changes under them", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 200);
    ai.answerWith(() => ({ text: ["{"], hold: true }));
    const asked = ai.nextRequest();
    const done = say(engine, chatId, "Now.");
    await asked;
    await engine.request("settings.set", { rememberStories: false });
    expect(await done).toMatchObject({ error: { code: "STORY_TOO_LARGE" } });
    const { length } = ai.requests;
    expect(length).toBeLessThanOrEqual(6);
    ai.letGo();
    expect((await read(engine, chatId)).chapters).toEqual([]);
    expect(ai.requests).toHaveLength(length);
  });

  it("ends every request when a message changes while its chapter is written", async () => {
    const { engine, ai, chatId, store } = await longStory({ helper: false });
    await fill(engine, chatId, 1, 200);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    const { messages } = await engine.request("messages.page", { chatId, limit: 300 });
    const first = messages.find((one) => words(one).startsWith("Marker1 "));
    const markers = (text: string) => [...text.matchAll(/Marker\d+ /g)].map(([one]) => one);
    let chapterOne: Set<string> | undefined;
    let isChanged = false;
    ai.answerWith((request) => {
      const said = writerOf(request);
      chapterOne ??= new Set(markers(said.text));
      const isFirst = markers(said.text).every((one) => chapterOne?.has(one));
      return { text: [answerAs(said, { broken: !isFirst })], hold: !isChanged || !isFirst };
    });
    const asked = ai.nextRequest();
    await engine.request("settings.set", { memoryCostAccepted: true });
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await asked;
    await expect.poll(() => ai.requests.length).toBe(6);
    await engine.request("messages.edit", { chatId, messageId: first?.id ?? "", text: "Changed." });
    isChanged = true;
    ai.letGo();
    await settled(engine, chatId);
    const rows = await store.all("SELECT id FROM usage_log WHERE purpose = 'memory'");
    expect(rows.length).toBeGreaterThanOrEqual(ai.requests.length);
    expect((await read(engine, chatId)).chapters).toEqual([]);
    ai.letGo();
  });

  it("keeps a memory that the person changes while its chapter is written again", async () => {
    const { engine, chatId, platform } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const third = facts.find((one) => one.about === "Marker3");
    if (!third?.messageId) throw new Error("No fact");
    const { db } = platform;
    const save = db.batch.bind(db);
    db.batch = async (name, statements, options) => {
      if (statements.some(({ sql }) => sql.includes("INTO story_chapters"))) {
        db.batch = save;
        await engine.request("memory.save", { chatId, id: third.id, fact: "Mine." });
      }
      return save(name, statements, options);
    };
    await engine.request("messages.edit", {
      chatId,
      messageId: third.messageId,
      text: "Nothing here.",
    });
    await say(engine, chatId, "Go on.");
    const after = await remembered(engine, chatId);
    expect(after.chapters.some((one) => one.isStale)).toBe(false);
    expect(after.facts.map((one) => one.fact)).toContain("Mine.");
  });

  it("says that the service failed when it takes too long", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    const real = AbortSignal.timeout.bind(AbortSignal);
    const late = () => AbortSignal.abort(new DOMException("Too late", "TimeoutError"));
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 180_000 ? late() : real(ms)));
    try {
      expect(await say(engine, chatId, "Now.")).toMatchObject({
        error: { code: "PROVIDER_ERROR" },
      });
    } finally {
      timeout.mockRestore();
    }
  });

  it("keeps a changed memory when a start cuts its chapter, and knows of the start", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts, hasStart } = await remembered(engine, chatId);
    expect(hasStart).toBe(false);
    const own = facts.find((one) => one.about === "Marker7");
    const from = facts.find((one) => one.about === "Marker5");
    if (!own || !from) throw new Error("No facts");
    await engine.request("memory.save", { chatId, id: own.id, fact: "Marker7 is mine." });
    await engine.request("memory.setStart", { chatId, messageId: from.messageId });
    const cut = await read(engine, chatId);
    expect(cut.hasStart).toBe(true);
    expect(cut.chapters).toEqual([]);
    expect(cut.facts.map((one) => one.fact)).toContain("Marker7 is mine.");
  });

  it("reads only the messages that changed since the last time", async () => {
    const { engine, chatId, platform } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const { db } = platform;
    const query = db.query.bind(db);
    let texts = 0;
    db.query = async (name, sql, params) => {
      const rows = await query(name, sql, params);
      if (sql.startsWith("SELECT id, updatedAt, searchText")) texts += rows.length;
      return rows;
    };
    await read(engine, chatId);
    expect(texts).toBe(0);
    const messageId = facts[0]?.messageId ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: "Changed." });
    expect((await read(engine, chatId)).chapters.some((one) => one.isStale)).toBe(true);
    expect(texts).toBe(1);
  });

  it("lets a story that trims itself go on while nothing can be remembered", async () => {
    const { engine, chatId } = await longStory({ helper: false });
    await engine.request("chats.update", { id: chatId, autoMoveStart: true });
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ status: "complete" });
    expect((await read(engine, chatId)).state.kind).toBe("asks");
    expect(await say(engine, chatId, "And now.")).toMatchObject({ status: "complete" });
  });

  it("stops asking once there is nothing to ask", async () => {
    const { engine, chatId } = await longStory({ helper: false });
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    await engine.request("chats.update", { id: chatId, memoryLimit: 30_000 });
    expect(await say(engine, chatId, "Now.")).toMatchObject({ status: "complete" });
    await expect
      .poll(async () => (await engine.request("memory.state", { chatId })).kind)
      .toBe("idle");
  });

  it("asks about a large cost even with a helper model, once for that time", async () => {
    const { engine, ai, chatId, connectionId } = await longStory();
    await engine.request("models.saveSettings", {
      connectionId,
      modelId: "test-model",
      inputPrice: 100,
      outputPrice: 100,
    });
    await fill(engine, chatId, 1, 100);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    expect((await read(engine, chatId)).state).toMatchObject({ kind: "asks", isLarge: true });
    expect(ai.requests).toHaveLength(0);
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await remembered(engine, chatId);
  });

  it("keeps scenes and changed memories in a copy", async () => {
    const { engine, chatId, store } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const own = facts.find((one) => one.about === "Marker2");
    if (!own?.messageId) throw new Error("No fact");
    await engine.request("memory.save", { chatId, id: own.id, fact: "Marker2 is mine." });
    const last = (await ids(engine, chatId)).at(-1) ?? "";
    const { id } = await engine.request("chats.fork", { chatId, messageId: last });
    const there = new Set(
      (await store.all<{ id: string }>("SELECT id FROM messages WHERE chatId = ?", [id])).map(
        (one) => one.id,
      ),
    );
    const rows = await store.all<{ scenesJson: string }>(
      "SELECT scenesJson FROM story_chapters WHERE chatId = ?",
      [id],
    );
    const scenes = rows.flatMap((one) => JSON.parse(one.scenesJson) as { messageId: string }[]);
    expect(scenes.length).toBeGreaterThan(0);
    expect(scenes.every((one) => there.has(one.messageId))).toBe(true);
    expect((await read(engine, id)).facts.map((one) => one.fact)).toContain("Marker2 is mine.");
    await engine.request("messages.delete", { chatId, messageId: own.messageId });
    const later = await engine.request("chats.fork", { chatId, messageId: last });
    const { facts: kept } = await read(engine, later.id);
    expect(kept.map((one) => one.fact)).toContain("Marker2 is mine.");
  });
});

const factAbout = <T extends { about: string }>(facts: readonly T[], n: number): T => {
  const found = facts.find((one) => one.about === `Marker${n}`);
  if (!found) throw new Error(`Nothing about Marker${n}`);
  return found;
};
/** As a real model does, says the same with other words when it is asked again. */
const reworded = (text: string) => text.replaceAll("harbour wall number", "old harbour wall, at");

describe("what the person decided stays", () => {
  it("starts where they say, also when the app may move the start by itself", async () => {
    const { engine, ai, chatId } = await longStory();
    await engine.request("chats.update", { id: chatId, autoMoveStart: true });
    await fill(engine, chatId, 1, 8);
    const from = (await ids(engine, chatId)).at(-4) ?? "";
    await engine.request("memory.setStart", { chatId, messageId: from });
    const page = await engine.request("messages.page", { chatId });
    expect(page.contextStartId).toBe(from);
    await say(engine, chatId, "Go on.");
    expect(lastReply(ai)).toContain("Marker5 ");
    expect(lastReply(ai)).not.toContain("Marker4 ");
  });

  it("keeps their start when the last reply is made again", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 8);
    await say(engine, chatId, "Go on.");
    const from = (await ids(engine, chatId)).at(-6) ?? "";
    await engine.request("memory.setStart", { chatId, messageId: from });
    const done = ended(engine, chatId);
    const messageId = (await ids(engine, chatId)).at(-1) ?? "";
    await engine.request("turn.regenerate", { chatId, messageId });
    await done;
    expect(lastReply(ai)).toContain("Marker5 ");
    expect(lastReply(ai)).not.toContain("Marker4 ");
  });

  it("doesn't bring back a forgotten memory in a new chapter over the same messages", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    await engine.request("memory.delete", { chatId, id: factAbout(facts, 7).id });
    await engine.request("memory.setStart", {
      chatId,
      messageId: factAbout(facts, 5).messageId,
    });
    await fill(engine, chatId, 61, 120);
    await say(engine, chatId, "Go on.");
    const after = await remembered(engine, chatId);
    expect(after.facts.map((one) => one.about)).toContain("Marker8");
    expect(after.facts.map((one) => one.about)).not.toContain("Marker7");
  });

  it("doesn't bring it back in other words, and keeps its neighbours", async () => {
    const { engine, ai, chatId } = await longStory();
    const kitchen =
      "Mira enters the kitchen. She hides the silver key under the stove. Then the brass lamp goes out.";
    let isAgain = false;
    ai.answerWith((request) => {
      const said = writerOf(request);
      if (!said.system.includes('"facts"') || !said.text.includes("silver key"))
        return answerAs(said);
      const fact = isAgain
        ? "The silver key lies under the stove, then forgotten"
        : "Mira hides a silver key in the kitchen, under the stove";
      return JSON.stringify({
        line: "A key.",
        facts: [
          { fact, about: "Mira", before: "", quote: "", find: ["key"], grade: 2 },
          { fact: "The brass lamp goes out", about: "Mira", before: "", quote: "", find: [] },
        ],
      });
    });
    await add(engine, chatId, kitchen);
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const key = facts.find((one) => one.fact.includes("silver key"));
    await engine.request("memory.delete", { chatId, id: key?.id ?? "" });
    const texts = async () => (await read(engine, chatId)).facts.map((one) => one.fact);
    expect(await texts()).toContain("The brass lamp goes out");
    isAgain = true;
    const [first] = (await engine.request("messages.page", { chatId, limit: 200 })).messages.filter(
      (one) => words(one).startsWith("Marker1 "),
    );
    await engine.request("messages.edit", {
      chatId,
      messageId: first?.id ?? "",
      text: "Nothing here.",
    });
    await say(engine, chatId, "Go on.");
    await remembered(engine, chatId);
    expect((await texts()).filter((one) => one.includes("silver key"))).toEqual([]);
    expect(await texts()).toContain("The brass lamp goes out");
  });

  it("doesn't bring it back when only the sentence beside it changes", async () => {
    const { engine, ai, chatId } = await longStory();
    ai.answerWith((request) => {
      const said = writerOf(request);
      if (!said.system.includes('"facts"') || !said.text.includes("silver key"))
        return answerAs(said);
      const key = { fact: "Mira hid the silver key while rain fell", about: "Mira", grade: 2 };
      return JSON.stringify({ line: "A key.", facts: [key] });
    });
    await add(engine, chatId, "Mira hid the silver key. The rain fell.");
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const key = facts.find((one) => one.fact.includes("silver key"));
    if (!key?.messageId) throw new Error("No key");
    await engine.request("memory.delete", { chatId, id: key.id });
    const text = "Mira hid the silver key. Snow fell.";
    await engine.request("messages.edit", { chatId, messageId: key.messageId, text });
    await say(engine, chatId, "Go on.");
    const after = await remembered(engine, chatId);
    expect(after.facts.filter((one) => one.fact.includes("silver key"))).toEqual([]);
  });

  it("takes a memory they changed as true again", async () => {
    const { engine, ai, chatId, store } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const [old, later] = [factAbout(facts, 4), factAbout(facts, 9)];
    await store.batch([
      {
        sql: "UPDATE story_facts SET replacesJson = json_array(?), updatedAt = updatedAt + 1 WHERE id = ?",
        params: [old.id, later.id],
      },
    ]);
    expect(factAbout((await read(engine, chatId)).facts, 4).isPast).toBe(true);
    await engine.request("memory.pin", { chatId, id: old.id, isPinned: true });
    const pinned = factAbout((await read(engine, chatId)).facts, 4);
    expect(pinned).toMatchObject({ isPast: true, isPinned: true });
    await engine.request("memory.save", { chatId, id: pinned.id, fact: "The zeppelin is back." });
    expect(factAbout((await read(engine, chatId)).facts, 4).isPast).toBe(false);
    await say(engine, chatId, "Go on.");
    expect(lastReply(ai)).toContain("- The zeppelin is back.");
    expect(lastReply(ai)).not.toContain("no longer true: The zeppelin");
  });

  it("brings pins and what they forgot along in a copy that ends inside a chapter", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    await engine.request("memory.pin", { chatId, id: factAbout(facts, 3).id, isPinned: true });
    await engine.request("memory.delete", { chatId, id: factAbout(facts, 4).id });
    const { id } = await engine.request("chats.fork", {
      chatId,
      messageId: factAbout(facts, 10).messageId ?? "",
    });
    expect((await read(engine, id)).facts).toMatchObject([{ about: "Marker3", isPinned: true }]);
    await fill(engine, id, 61, 160);
    await say(engine, id, "Go on.");
    const after = await remembered(engine, id);
    const abouts = after.facts.map((one) => one.about);
    expect(abouts).toContain("Marker5");
    expect(abouts).not.toContain("Marker4");
    expect(abouts.filter((one) => one === "Marker3")).toHaveLength(1);
  });

  it("leaves nothing of a deleted message in the memory", async () => {
    const { engine, ai, chatId, store } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    await say(engine, chatId, "Marker4 and Marker5?");
    const own = factAbout(facts, 4);
    await engine.request("memory.save", { chatId, id: own.id, fact: "Mara owns a zeppelin." });
    for (const n of [4, 5]) {
      const messageId = factAbout(facts, n).messageId ?? "";
      await engine.request("messages.delete", { chatId, messageId });
    }
    const kept = async () =>
      JSON.stringify([
        await store.all("SELECT * FROM story_facts WHERE chatId = ?", [chatId]),
        await store.all("SELECT line, recap, scenesJson FROM story_chapters WHERE chatId = ?", [
          chatId,
        ]),
        await store.all("SELECT promptJson FROM sent_prompts WHERE chatId = ?", [chatId]),
      ]);
    expect(await kept()).not.toMatch(/Marker[45] stands/);
    expect(await kept()).not.toContain("They wait at the harbour.");
    await say(engine, chatId, "Tell of the zeppelin.");
    expect(lastReply(ai)).toContain("Mara owns a zeppelin.");
    expect(lastReply(ai)).not.toContain("Marker4 stands");
  });

  it("doesn't quote a message that says something else now", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    const own = factAbout(facts, 4);
    await engine.request("memory.save", { chatId, id: own.id, fact: "Mara owns a zeppelin." });
    const messageId = own.messageId ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: "Nothing here." });
    await say(engine, chatId, "Tell of the zeppelin.");
    expect(lastReply(ai)).toContain("Mara owns a zeppelin.");
    expect(lastReply(ai)).not.toContain("Marker4 stands");
  });
});

describe("a reply and its memory", () => {
  it("asks once about a large cost of the story's own model", async () => {
    const { engine, ai, chatId, connectionId } = await longStory({ helper: false });
    await engine.request("models.saveSettings", {
      connectionId,
      modelId: "test-model",
      inputPrice: 100,
      outputPrice: 100,
    });
    await fill(engine, chatId, 1, 100);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    expect(ai.requests).toHaveLength(0);
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await remembered(engine, chatId);
  });

  it("takes less room when the characters and notes need it", async () => {
    const { engine, chatId } = await longStory();
    await fill(engine, chatId, 1, 60);
    const fixed = async () => {
      const { parts, limit, reserve } = await engine.request("memory.measure", { chatId });
      const { story: _, memory: __, ...others } = parts;
      return limit - reserve - Object.values(others).reduce((sum, one) => sum + one, 0);
    };
    const sentence = "A long note about the harbour. ";
    const text = sentence.repeat(Math.floor(((await fixed()) - 1_000) / 8));
    await engine.request("notes.save", { chatId, text });
    expect(await fixed()).toBeGreaterThan(500);
    expect(await fixed()).toBeLessThan(1_600);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ status: "complete" });
    await remembered(engine, chatId);
    expect(await say(engine, chatId, "Go on.")).toMatchObject({ status: "complete" });
  });

  it("stops the writing that only this reply asked for", async () => {
    const { engine, ai, chatId } = await longStory();
    await fill(engine, chatId, 1, 200);
    ai.answerWith((request) => ({ text: [answerAs(writerOf(request))], hold: true }));
    const done = say(engine, chatId, "Now.");
    await expect.poll(() => ai.requests.length).toBe(6);
    await engine.request("turn.stop", { chatId });
    expect(await done).toMatchObject({ status: "stopped" });
    await expect
      .poll(async () => (await engine.request("memory.state", { chatId })).kind)
      .toBe("idle");
    ai.letGo();
    await engine.request("chats.delete", { ids: [chatId] });
    expect(ai.requests).toHaveLength(6);
  });

  it("marks what a later part of the story made untrue", async () => {
    const { engine, ai, chatId } = await longStory();
    ai.answerWith((request) => {
      const said = writerOf(request);
      if (!said.system.includes("every pair number")) {
        return answerAs(said).replaceAll("It stood elsewhere", "Marker4 stood there");
      }
      const pairs = said.text
        .split("\n\n")
        .map((pair, i) => [i + 1, pair.includes("Earlier: Marker4 ") ? "replaced" : "both"]);
      return JSON.stringify(Object.fromEntries(pairs));
    });
    await fill(engine, chatId, 1, 9);
    await add(engine, chatId, line(10, "moved10 "));
    await fill(engine, chatId, 11, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    expect(facts.filter((one) => one.isPast).map((one) => one.about)).toEqual(["Marker4"]);
    await say(engine, chatId, "Go on.");
    expect(lastReply(ai)).toContain("no longer true: Marker4 stands");
  });

  it("asks again when another model would write than the one they agreed to", async () => {
    const { engine, chatId, connectionId, ai } = await longStory();
    const price = { inputPrice: 100, outputPrice: 100 };
    for (const modelId of ["test-model", "other-model"]) {
      await engine.request("models.saveSettings", { connectionId, modelId, ...price });
    }
    await fill(engine, chatId, 1, 100);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ error: { code: "MEMORY_ASKS" } });
    await engine.request("settings.set", { memoryModel: { connectionId, modelId: "other-model" } });
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await expect
      .poll(async () => (await engine.request("memory.state", { chatId })) as object)
      .toMatchObject({ kind: "asks", modelId: "other-model" });
    expect(ai.requests).toHaveLength(0);
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await remembered(engine, chatId);
  });

  it("says what the story's own model costs before it steps in", async () => {
    const { engine, ai, chatId } = await longStory();
    ai.answerWith((request) => answerAs(writerOf(request), { broken: true }));
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    expect((await read(engine, chatId)).state).toMatchObject({ canUseStoryModel: true });
    const before = ai.requests.length;
    ai.answerWith((request) => answerAs(writerOf(request)));
    await engine.request("memory.retry", { chatId, useStoryModel: true });
    await settled(engine, chatId);
    expect((await read(engine, chatId)).state.kind).toBe("asks");
    expect(ai.requests).toHaveLength(before);
    await engine.request("memory.retry", { chatId, isAgreed: true });
    await remembered(engine, chatId);
  });

  it("is written by the helper model when the story itself has no model", async () => {
    const { engine, chatId, connectionId } = await longStory();
    const { cast } = await engine.request("chats.open", { id: chatId });
    const model = { connectionId, modelId: "test-model" };
    for (const { id } of cast.filter((one) => one.kind === "ai")) {
      await engine.request("cast.update", { chatId, id, model });
    }
    await engine.request("settings.set", { mainModel: null });
    await fill(engine, chatId, 1, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ status: "complete" });
    await remembered(engine, chatId);
  });

  it("reads a message to its end that is longer than the helper model can read", async () => {
    const { engine, chatId, connectionId } = await longStory();
    const small = { connectionId, modelId: "small-model" };
    await engine.request("models.saveSettings", { ...small, contextWindow: 2_000 });
    await engine.request("settings.set", { helperModel: small });
    await add(engine, chatId, `${"The rain keeps falling. ".repeat(260)}${line(1)}`);
    await fill(engine, chatId, 2, 60);
    expect(await say(engine, chatId, "Now.")).toMatchObject({ status: "complete" });
    const { facts } = await remembered(engine, chatId);
    expect(facts.map((one) => one.about)).toContain("Marker1");
  });
});

describe("two devices", () => {
  it("never ask about a story because one of them wrote its memory", async () => {
    const { phone, laptop } = await two();
    const { engine, ai, connectionId } = phone;
    ai.answerWith((request) => answerAs(writerOf(request)));
    await engine.request("settings.set", { helperModel: { connectionId, modelId: "test-model" } });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", { id: chatId, memoryLimit: LIMIT });
    await fill(engine, chatId, 1, 60);
    await catchUp(engine, laptop.engine);
    await add(laptop.engine, chatId, "From the laptop");
    const { id } = await laptop.engine.request("memory.save", { chatId, fact: "Mara sings." });
    await engine.request("memory.save", { chatId, fact: "Mara dances." });
    await catchUp(laptop.engine, engine);
    await catchUp(engine, laptop.engine);
    for (const device of [engine, laptop.engine]) {
      expect(await device.request("sync.conflicts")).toEqual([]);
      const texts = (await device.request("messages.page", { chatId })).messages.map(words);
      expect(texts.at(-1)).toBe("From the laptop");
      const { facts } = await read(device, chatId);
      expect(facts.map((one) => one.fact).sort()).toEqual(["Mara dances.", "Mara sings."]);
    }
    await laptop.engine.request("memory.delete", { chatId, id });
    await laptop.engine.request("chats.delete", { ids: [chatId] });
    await catchUp(laptop.engine, engine);
    expect((await engine.request("chats.list", {})).chats).toEqual([]);
  });

  it("never lets a rewrite on one undo what the person changed on the other", async () => {
    const { phone, laptop } = await two();
    const { engine, ai, connectionId } = phone;
    let isAgain = false;
    ai.answerWith((request) => {
      const said = answerAs(writerOf(request));
      return isAgain ? reworded(said) : said;
    });
    await engine.request("settings.set", { helperModel: { connectionId, modelId: "test-model" } });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", { id: chatId, memoryLimit: LIMIT });
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts } = await remembered(engine, chatId);
    await catchUp(engine, laptop.engine);
    const other = laptop.engine;
    const [own, gone, pinned] = [4, 5, 6].map((n) => factAbout(facts, n).id);
    await other.request("memory.save", { chatId, id: own, fact: "Mine." });
    await other.request("memory.delete", { chatId, id: gone ?? "" });
    await other.request("memory.pin", { chatId, id: pinned ?? "", isPinned: true });
    isAgain = true;
    const messageId = factAbout(facts, 3).messageId ?? "";
    await engine.request("messages.edit", { chatId, messageId, text: "Nothing here." });
    await say(engine, chatId, "Go on.");
    expect(factAbout((await remembered(engine, chatId)).facts, 5).fact).toContain("old harbour");
    await catchUp(other, engine);
    await catchUp(engine, other);
    for (const device of [engine, other]) {
      const after = (await read(device, chatId)).facts;
      expect(after.filter((one) => one.about === "Marker4").map((one) => one.fact)).toEqual([
        "Mine.",
      ]);
      expect(after.map((one) => one.about)).not.toContain("Marker5");
      expect(factAbout(after, 6).isPinned).toBe(true);
    }
  });
});

describe("over a long time", () => {
  it("carries a story of 600 messages without ever stopping or warning", async () => {
    const { engine, ai, chatId } = await longStory();
    for (let n = 1; n <= 600; n += 50) {
      await fill(engine, chatId, n, n + 48);
      expect(await say(engine, chatId, line(n + 49))).toMatchObject({ status: "complete" });
      await settled(engine, chatId);
    }
    const memory = await read(engine, chatId);
    expect(memory.state).toEqual({ kind: "idle" });
    expect(new Set(memory.facts.map((one) => one.about)).size).toBeGreaterThan(550);
    await say(engine, chatId, "Who was beacon12?");
    const reply = ai.requests
      .map(writerOf)
      .findLast(({ text }) => text.includes("Who was beacon12?"));
    const sent = ai.requests
      .map((request) => JSON.stringify(request.body.messages))
      .findLast((text) => text.includes("Who was beacon12?") && text.includes("They wait"));
    expect(reply).toBeDefined();
    expect(sent).toContain("Marker12 stands by the harbour wall");
    expect(await engine.request("memory.measure", { chatId })).toMatchObject({
      isNearLimit: false,
      isOverLimit: false,
    });
  }, 30_000);

  it("keeps the chapters that were written when the app closes halfway", async () => {
    const s = await longStory();
    const { engine, ai, chatId, dir, platform } = s;
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const before = await remembered(engine, chatId);
    await fill(engine, chatId, 61, 180);
    ai.answerWith(() => ({ text: ["{"], hold: true }));
    const asked = ai.nextRequest();
    void say(engine, chatId, "Later.");
    await asked;
    await platform.close();
    ai.letGo();
    ai.answerWith((request) => answerAs(writerOf(request)));
    const again = await setup(dir, ai);
    expect((await read(again.engine, chatId)).facts).toHaveLength(before.facts.length);
    const done = ended(again.engine, chatId);
    await again.engine.request("turn.reply", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
    const after = await remembered(again.engine, chatId, before.chapters.length + 1);
    expect(after.facts.length).toBeGreaterThan(before.facts.length);
  });

  it("travels to another device, with what was deleted there staying gone", async () => {
    const { phone, laptop } = await two();
    const { engine, ai, connectionId } = phone;
    ai.answerWith((request) => answerAs(writerOf(request)));
    await engine.request("settings.set", { helperModel: { connectionId, modelId: "test-model" } });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", { id: chatId, memoryLimit: LIMIT });
    await fill(engine, chatId, 1, 60);
    await say(engine, chatId, "Now.");
    const { facts, chapters } = await remembered(engine, chatId);
    await catchUp(engine, laptop.engine);
    const there = await read(laptop.engine, chatId);
    expect(there.facts.map((one) => one.id)).toEqual(facts.map((one) => one.id));
    expect(there.chapters).toEqual(chapters);
    await laptop.engine.request("memory.delete", { chatId, id: facts[0]?.id ?? "" });
    await catchUp(laptop.engine, engine);
    expect((await read(engine, chatId)).facts).toHaveLength(facts.length - 1);
  });
});
