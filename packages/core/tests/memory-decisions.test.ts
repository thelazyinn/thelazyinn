import { describe, expect, it } from "vitest";
import { ended, say, setup, tale, words } from "./engine-setup.js";
import {
  add,
  answerAs,
  fill,
  ids,
  LIMIT,
  lastReply,
  line,
  longStory,
  read,
  remembered,
  settled,
  writerOf,
} from "./memory-setup.js";
import { catchUp, two } from "./sync-setup.js";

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
