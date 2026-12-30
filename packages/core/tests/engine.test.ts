import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodePlatform } from "@thelazyinn/node-host";
import { describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { createEngine, type EngineEvents } from "../src/index.js";
import { connected, ended, PNG, person, say, setup, tale, words } from "./engine-setup.js";

describe("connections", () => {
  it("says clearly that a key is refused, and never repeats it", async () => {
    const { engine, ai } = await setup();
    const { id } = await engine.request("connections.save", {
      name: "Bad",
      protocol: "openai-completions",
      baseUrl: ai.url,
      usesKey: true,
      key: "wrong",
    });
    const error = await engine.request("connections.test", { id }).catch((e) => e);
    expect(error).toMatchObject({ code: "KEY_REFUSED" });
    expect(error.providerMessage).not.toContain("sk-wrong");
  });

  it("reports an address nothing answers at", async () => {
    const { engine } = await setup();
    const { id } = await engine.request("connections.save", {
      name: "Gone",
      protocol: "openai-completions",
      baseUrl: "http://127.0.0.1:9/v1",
      usesKey: false,
    });
    await expect(engine.request("connections.test", { id })).rejects.toMatchObject({
      code: "OFFLINE_OR_BLOCKED",
    });
  });

  it("forgets the key when the address changes to another server", async () => {
    const { engine, connectionId } = await connected();
    expect((await engine.request("connections.list"))[0]?.hasKey).toBe(true);
    await engine.request("connections.save", {
      id: connectionId,
      name: "Moved",
      protocol: "openai-completions",
      baseUrl: "https://example.com/v1",
      usesKey: true,
    });
    expect((await engine.request("connections.list"))[0]?.hasKey).toBe(false);
  });

  it("clears what pointed at a deleted connection", async () => {
    const { engine, connectionId } = await connected();
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", {
      id: chatId,
      model: { connectionId, modelId: "test-model" },
    });
    await engine.request("connections.delete", { id: connectionId });
    expect((await engine.request("settings.get")).mainModel).toBeNull();
    expect((await engine.request("chats.open", { id: chatId })).model).toBeNull();
    expect(await say(engine, chatId, "Hello?")).toMatchObject({ error: { code: "NO_MODEL" } });
  });
});

describe("a turn", () => {
  it("starts with a filled-in greeting, sends the key, streams and saves the reply", async () => {
    const { engine, ai, events } = await connected();
    const chatId = await tale(engine, "Mara");
    const before = await engine.request("chats.open", { id: chatId });
    expect(words(before.messages[0])).toBe("Welcome, You. I'm Mara.");
    expect(before.messages[0]?.versionCount).toBe(2);

    ai.next(["The fire ", "crackles ", "softly."]);
    expect(await say(engine, chatId, "Good evening")).toMatchObject({ status: "complete" });
    expect(ai.requests[0]?.headers.authorization).toBe("Bearer secret-key");

    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages.map(words)).toEqual([
      "Welcome, You. I'm Mara.",
      "Good evening",
      "The fire crackles softly.",
    ]);
    expect(messages[2]).toMatchObject({ status: "complete", modelId: "test-model" });
    const pieces = events
      .filter((e) => e.name === "reply")
      .map((e) => e.data as EngineEvents["reply"]);
    let shown = "";
    for (const piece of pieces) {
      expect(piece.start).toBe(shown.length);
      shown += piece.piece;
    }
    expect(shown).toBe("The fire crackles softly.");

    const sent = ai.requests[0]?.body.messages ?? [];
    expect(sent[0]?.role).toBe("system");
    expect(JSON.stringify(sent[0])).toContain("Mara is a regular.");
    expect(sent.slice(1).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const usage = await engine.request("usage.summary", { since: 0 });
    expect(usage.total).toMatchObject({ requests: 1, inputTokens: 400, outputTokens: 20 });
    expect(usage.days[0]).toMatchObject({ requests: 1, inputTokens: 400, outputTokens: 20 });
    expect(usage.stories[0]?.chatId).toBe(chatId);
    const last = await engine.request("prompt.lastSent", { chatId });
    expect(last?.messageId).toBe(messages[2]?.id);
  });

  it("sends reasoning_effort and streams thinking live before prose arrives", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", {
      id: chatId,
      generation: { thinking: "high" },
    });

    const sawThinking = new Promise<EngineEvents["reply"]>((resolve) => {
      const off = engine.on("reply", (piece) => {
        if (piece.kind === "thinking") {
          off();
          resolve(piece);
        }
      });
    });

    ai.next({
      thinking: ["Checking the mood. ", "Keep it warm."],
      holdAfterThinking: true,
      text: ["She smiles."],
    });
    const done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "Hello" });

    const thinkingPiece = await sawThinking;
    expect(thinkingPiece.piece).toContain("Checking the mood.");
    expect(ai.requests[0]?.body.reasoning_effort).toBe("high");

    ai.letGo();
    expect(await done).toMatchObject({ status: "complete" });

    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages[2]?.parts).toMatchObject([
      { type: "thinking", text: "Checking the mood. Keep it warm." },
      { type: "text", text: "She smiles." },
    ]);
  });

  it("does not force reasoning_effort on models known not to support thinking", async () => {
    const { engine, ai, connectionId } = await connected();
    ai.setModels({ data: [{ id: "plain-model", context_length: 32_000, thinking: false }] });
    await engine.request("connections.test", { id: connectionId });
    await engine.request("settings.set", {
      mainModel: { connectionId, modelId: "plain-model" },
    });
    const chatId = await tale(engine, "Mara");
    await engine.request("chats.update", { id: chatId, generation: { thinking: "high" } });
    ai.next(["Just prose."]);
    expect(await say(engine, chatId, "Hi")).toMatchObject({ status: "complete" });
    expect(ai.requests[0]?.body.reasoning_effort).toBeUndefined();
  });

  it("persists typography, stream reveal, and conversation width settings", async () => {
    const { engine } = await setup();
    expect(await engine.request("settings.get")).toMatchObject({
      textSize: null,
      lineHeight: null,
      paragraphGap: null,
      conversationWidth: "default",
      streamReveal: "smooth",
    });
    await engine.request("settings.set", {
      lineHeight: 1.55,
      paragraphGap: 0.5,
      conversationWidth: "wide",
      streamReveal: "paragraph",
    });
    expect(await engine.request("settings.get")).toMatchObject({
      lineHeight: 1.55,
      paragraphGap: 0.5,
      conversationWidth: "wide",
      streamReveal: "paragraph",
    });
    await engine.request("settings.set", { lineHeight: null });
    expect(await engine.request("settings.get")).toMatchObject({
      lineHeight: null,
      paragraphGap: 0.5,
    });
  });

  it("gives settings with a font that is gone the one that took its place", async () => {
    const { engine, platform } = await setup();
    const store = new Store(platform.db);
    await store.batch(
      [
        ["uiFont", "plus-jakarta-sans"],
        ["readingFont", "lora"],
      ].map(([key = "", value]) => ({
        sql: "INSERT OR REPLACE INTO settings (key, valueJson, updatedAt) VALUES (?, ?, 1)",
        params: [key, JSON.stringify(value)],
      })),
    );
    expect(await engine.request("settings.get")).toMatchObject({
      uiFont: "nunito-sans",
      readingFont: "literata",
    });
  });

  it("puts a deleted message back until it is deleted for good", async () => {
    const { engine, ai, platform } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next(["The lamp went out."]);
    await say(engine, chatId, "What happened?");
    const texts = async () =>
      (await engine.request("messages.page", { chatId })).messages.map(words);
    const before = await texts();
    const { messages } = await engine.request("messages.page", { chatId });
    const messageId = messages.at(-1)?.id ?? "";

    await engine.request("messages.delete", { chatId, messageId, canUndo: true });
    expect(await texts()).toEqual(before.slice(0, -1));
    await engine.request("messages.restore", { chatId, messageId });
    expect(await texts()).toEqual(before);

    await engine.request("messages.delete", { chatId, messageId, canUndo: true });
    await engine.request("messages.delete", { chatId, messageId });
    const store = new Store(platform.db);
    expect(await store.all("SELECT messageId FROM message_originals")).toEqual([]);
    await expect(engine.request("messages.restore", { chatId, messageId })).rejects.toThrow();
    expect(await texts()).toEqual(before.slice(0, -1));
  });

  it("puts a deleted note back where it stood", async () => {
    const { engine } = await connected();
    const chatId = await tale(engine, "Mara");
    for (const text of ["A", "B", "C"]) await engine.request("notes.save", { chatId, text });
    const notes = async () => (await engine.request("chats.open", { id: chatId })).notes;
    const id = (await notes())[0]?.id ?? "";
    const place = await engine.request("notes.delete", { chatId, id });
    await engine.request("notes.save", { chatId, text: "A", place });
    expect((await notes()).map(({ text }) => text)).toEqual(["A", "B", "C"]);
  });

  it("keeps the user's message when the request fails, and leaves no empty reply", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next({ status: 401, body: JSON.stringify({ error: { message: "No." } }) });
    const end = await say(engine, chatId, "Are you there?");
    expect(end).toMatchObject({ status: "failed", error: { code: "KEY_REFUSED" } });
    const { messages, turn } = await engine.request("chats.open", { id: chatId });
    expect(messages.map(words)).toEqual(["Welcome, You. I'm Mara.", "Are you there?"]);
    expect(turn).toBeNull();
    ai.next(["Now I am."]);
    const done = ended(engine, chatId);
    await engine.request("turn.reply", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
  });

  it("refuses a second turn while one runs, and stopping keeps what arrived", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next({ text: ["Once upon"], hold: true });
    const writing = new Promise<void>((resolve) => {
      engine.on("turn", (t) => t.stage === "writing" && resolve());
    });
    const done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "A story" });
    await writing;
    await expect(engine.request("turn.send", { chatId, text: "More" })).rejects.toMatchObject({
      code: "BUSY",
    });
    await engine.request("turn.stop", { chatId });
    expect(await done).toMatchObject({ status: "stopped" });
    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages.at(-1)).toMatchObject({ status: "stopped" });
    expect(words(messages.at(-1))).toBe("Once upon");
  });

  it("keeps a broken-off reply with its error, and continues the same message", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next({ text: ["She opened the"], finish: "length" });
    expect(await say(engine, chatId, "Go on")).toMatchObject({ error: { code: "CUT_OFF" } });
    const cut = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    ai.next([" door."]);
    const done = ended(engine, chatId);
    await engine.request("turn.continue", { chatId, messageId: cut?.id ?? "" });
    expect(await done).toMatchObject({ status: "complete" });
    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(messages).toHaveLength(3);
    expect(messages.at(-1)).toMatchObject({ id: cut?.id, status: "complete", error: null });
    expect(words(messages.at(-1))).toBe("She opened the door.");
  });

  it("swipes, undoes and gives the words back", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next(["First."], ["Second."]);
    await say(engine, chatId, "Hello");
    const first = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    const done = ended(engine, chatId);
    await engine.request("turn.regenerate", { chatId, messageId: first?.id ?? "" });
    await done;
    const second = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    expect(words(second)).toBe("Second.");
    expect(second).toMatchObject({ versionCount: 2, versionIndex: 1 });
    expect(JSON.stringify(ai.requests[1]?.body)).not.toContain("First.");
    await engine.request("messages.select", { chatId, messageId: first?.id ?? "" });
    const undone = await engine.request("turn.undo", { chatId });
    expect(undone?.draftText).toBe("Hello");
    const after = await engine.request("chats.open", { id: chatId });
    expect(after.messages).toHaveLength(1);
    expect(after.draft.text).toBe("Hello");
  });

  it("restores a reply cut off by closing the app", async () => {
    const { engine, ai, dir, platform } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next({ text: ["Half a"], hold: true });
    const writing = new Promise<void>((resolve) => {
      engine.on("turn", (t) => t.stage === "writing" && resolve());
    });
    await engine.request("turn.send", { chatId, text: "Hi" });
    await writing;
    await platform.close();
    const again = await setup(dir, ai);
    const { messages } = await again.engine.request("chats.open", { id: chatId });
    expect(messages.at(-1)).toMatchObject({ status: "stopped" });
    expect(words(messages.at(-1))).toBe("Half a");
  });

  it("sends pictures, and says so when the model can't see them", async () => {
    const { engine, ai, connectionId } = await connected();
    const chatId = await tale(engine, "Mara");
    const file = new Blob([PNG], { type: "image/png" });
    const picture = await engine.request("files.add", { file });
    let done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "Look", files: [picture] });
    expect(await done).toMatchObject({ status: "complete" });
    expect(JSON.stringify(ai.requests[0]?.body.messages.at(-1))).toContain(PNG.toString("base64"));
    ai.setModels({
      data: [{ id: "test-model", architecture: { input_modalities: ["text"] } }],
    });
    await engine.request("connections.test", { id: connectionId });
    done = ended(engine, chatId);
    await engine.request("turn.send", { chatId, text: "And now?" });
    expect(await done).toMatchObject({ error: { code: "NO_PICTURES" } });
  });

  it("writes as the user into the message box, not into the story", async () => {
    const { engine, ai, events } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next(["You: I order ", "a cider."]);
    const done = ended(engine, chatId);
    await engine.request("turn.writeAsMe", { chatId });
    await done;
    const text = events
      .filter((e) => e.name === "draft")
      .map((e) => (e.data as EngineEvents["draft"]).piece)
      .join("");
    expect(text).toBe("I order a cider.");
    expect((await engine.request("chats.open", { id: chatId })).messages).toHaveLength(1);
    const stages = events
      .filter((e) => e.name === "turn")
      .map((e) => e.data as EngineEvents["turn"])
      .filter((t) => t.stage !== "ended");
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.every((t) => t.isDraft === true)).toBe(true);
  });

  it("names the story after the first reply, unless the user already did", async () => {
    const { engine, ai } = await connected();
    await engine.request("settings.set", { autoTitles: true });
    const chatId = await tale(engine, "Mara");
    ai.next(["Hello."], ['"A Quiet Fire."']);
    const named = new Promise<void>((resolve) => {
      const off = engine.on("changed", async ({ what }) => {
        if (what !== "chats") return;
        const { title } = await engine.request("chats.open", { id: chatId });
        if (title !== "A Quiet Fire") return;
        off();
        resolve();
      });
    });
    await say(engine, chatId, "Evening");
    await named;
    const other = await tale(engine, "Tobin");
    await engine.request("chats.update", { id: other, title: "Mine" });
    await say(engine, other, "Hi");
    expect(ai.requests).toHaveLength(3);
  });
});

describe("group stories", () => {
  it("sends every card in a fixed order and names the speaker last", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara", "Tobin");
    const { cast } = await engine.request("chats.open", { id: chatId });
    const id = (name: string) => cast.find((m) => m.name === name)?.id;
    ai.next(["Mara: Evening."], ["Tobin: Aye."]);
    await say(engine, chatId, "Hello both", id("Mara"));
    await say(engine, chatId, "And you?", id("Tobin"));
    const [a, b] = ai.requests.map((r) => r.body.messages);
    expect(a?.[0]).toEqual(b?.[0]);
    const system = JSON.stringify(a?.[0]);
    expect(system.indexOf("Mara is a regular")).toBeLessThan(system.indexOf("Tobin is a regular"));
    expect(JSON.stringify(a?.at(-1))).toContain("in character as Mara");
    expect(JSON.stringify(b?.at(-1))).toContain("in character as Tobin");
    expect(JSON.stringify(b)).toContain("Mara: Evening.");
    const { messages } = await engine.request("chats.open", { id: chatId });
    expect(words(messages.at(-1))).toBe("Aye.");
  });

  it("lets the AI pick, honours @name, skips muted people and falls back in order", async () => {
    const { engine, ai, events } = await connected();
    const chatId = await tale(engine, "Mara", "Tobin", "Wren");
    const { cast } = await engine.request("chats.open", { id: chatId });
    const name = (id?: string | null) => cast.find((m) => m.id === id)?.name;
    const speaker = async () =>
      name((await engine.request("chats.open", { id: chatId })).messages.at(-1)?.participantId);
    ai.next(["Tobin"], ["Aye."]);
    await say(engine, chatId, "Who's there?");
    expect(await speaker()).toBe("Tobin");
    ai.next(["Chirp."]);
    await say(engine, chatId, "@Wren sing for us");
    expect(await speaker()).toBe("Wren");
    expect(ai.requests).toHaveLength(3);
    const tobin = cast.find((m) => m.name === "Tobin")?.id ?? "";
    await engine.request("cast.update", { chatId, id: tobin, isMuted: true });
    ai.next(["Tobin, surely"], ["Hm."]);
    await say(engine, chatId, "Anyone?");
    expect(await speaker()).toBe("Mara");
    expect(events.some((e) => e.name === "notice")).toBe(true);
  });

  it("lets them answer each other until it is the turn of the person", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara", "Tobin");
    const { cast } = await engine.request("chats.open", { id: chatId });
    const mara = cast.find((m) => m.name === "Mara")?.id;
    const said = async () =>
      (await engine.request("messages.page", { chatId })).messages.map(words).slice(1);
    await engine.request("chats.update", { id: chatId, own: { groupReplies: "several" } });
    const player = cast.find((m) => m.kind === "human")?.name ?? "";
    ai.next(["Ask Tobin."], ["next: Tobin"], ["No idea."], [`next: ${player}`]);
    await say(engine, chatId, "Who did it?", mara);
    await expect.poll(() => ai.requests.length).toBe(4);
    expect(await said()).toEqual(["Who did it?", "Ask Tobin.", "No idea."]);
    // The person is described just like everyone else, and whoever spoke last isn't offered.
    const question = JSON.stringify(ai.requests[1]?.body.messages);
    expect(question).toContain("- Tobin: It is most likely the turn of Tobin.");
    expect(question).toContain(`- ${player}: It is most likely the turn of ${player}.`);
    expect(question).not.toContain("the turn of Mara");

    // The person speaks up while it is being decided, so it is their turn.
    ai.next(["Well."], { text: ["next: Tobin"], hold: true }, ["Yes?"], [`next: ${player}`]);
    await say(engine, chatId, "And now?", mara);
    await expect.poll(() => ai.requests.length).toBe(6);
    await say(engine, chatId, "Wait.", mara);
    ai.letGo();
    await expect.poll(() => ai.requests.length).toBe(8);
    expect((await said()).slice(3)).toEqual(["And now?", "Well.", "Wait.", "Yes?"]);
  });

  it("has nobody speak up any more once the story was changed", async () => {
    const { engine, ai, platform } = await connected();
    const chatId = await tale(engine, "Mara", "Tobin");
    const { cast } = await engine.request("chats.open", { id: chatId });
    await engine.request("chats.update", { id: chatId, own: { groupReplies: "several" } });
    ai.next(["Well."], { text: ["next: Tobin"], hold: true });
    await say(engine, chatId, "Hm?", cast.find((m) => m.name === "Mara")?.id);
    await expect.poll(() => ai.requests.length).toBe(2);
    const { messages } = await engine.request("chats.open", { id: chatId });
    const messageId = messages.at(-1)?.id ?? "";
    await engine.request("messages.delete", { chatId, messageId });
    const store = new Store(platform.db);
    await expect
      .poll(() => store.one("SELECT outcome FROM usage_log WHERE purpose = 'speaker'"))
      .toEqual({ outcome: "stopped" });
    ai.letGo();
  });

  it("gives the person the turn after six replies", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara", "Tobin");
    const { cast } = await engine.request("chats.open", { id: chatId });
    await engine.request("chats.update", { id: chatId, own: { groupReplies: "several" } });
    for (let round = 0; round < 6; round += 1) {
      ai.next([`Reply ${round + 1}`], [`next: ${round % 2 ? "Mara" : "Tobin"}`]);
    }
    const mara = cast.find((m) => m.name === "Mara")?.id;
    await say(engine, chatId, "Discuss.", mara);
    await expect.poll(() => ai.requests.length).toBe(11);
    const said = async () =>
      (await engine.request("messages.page", { chatId })).messages.map(words);
    await expect.poll(async () => (await said()).at(-1)).toBe("Reply 6");
    expect(ai.requests).toHaveLength(11);
  });

  it("asks for a replacement when a character was deleted", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    const [mara] = await engine.request("characters.list");
    await engine.request("characters.delete", { id: mara?.id ?? "" });
    expect(await say(engine, chatId, "Hello?")).toMatchObject({
      error: { code: "CHARACTER_MISSING" },
    });
    expect(ai.requests).toHaveLength(0);
    const { cast, messages } = await engine.request("chats.open", { id: chatId });
    const gone = cast.find((m) => m.isMissing);
    expect(gone?.name).toBe("Mara");
    expect(messages).toHaveLength(2);
    const { id } = await engine.request("characters.save", person("Ada"));
    await engine.request("cast.replace", { chatId, id: gone?.id ?? "", characterId: id });
    const done = ended(engine, chatId);
    await engine.request("turn.reply", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
  });
});

describe("long stories", () => {
  it("stops before spending, then leaves out the oldest messages when allowed", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    for (let i = 0; i < 6; i += 1) {
      await engine.request("turn.send", {
        chatId,
        text: `${i} ${"word ".repeat(400)}`,
        noReply: true,
      });
    }
    await engine.request("chats.update", {
      id: chatId,
      memoryLimit: 4_000,
      own: { rememberStories: false },
    });
    const memory = await engine.request("memory.measure", { chatId });
    expect(memory).toMatchObject({ isOverLimit: true, isNearLimit: true, limit: 4_000 });
    expect(memory.parts.story).toBeGreaterThan(memory.parts.characters ?? 0);
    expect(await say(engine, chatId, "Still there?")).toMatchObject({
      error: { code: "STORY_TOO_LARGE" },
    });
    expect(ai.requests).toHaveLength(0);

    await engine.request("chats.update", { id: chatId, autoMoveStart: true });
    const done = ended(engine, chatId);
    await engine.request("turn.reply", { chatId });
    expect(await done).toMatchObject({ status: "complete" });
    const after = await engine.request("chats.open", { id: chatId });
    expect(after.contextStartId).not.toBeNull();
    expect(after.messages).toHaveLength(9);
    const sent = JSON.stringify(ai.requests[0]?.body.messages);
    expect(sent).not.toContain("0 word word");
    expect(sent).toContain("Still there?");
  });

  it("always sends pinned notes, and hidden prompts can be changed and reset", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    await engine.request("notes.save", { chatId, text: "It is raining." });
    await engine.request("prompt.overrides.save", { key: "writeAsMe", text: "Be {{user}}!" });
    const done = ended(engine, chatId);
    await engine.request("turn.writeAsMe", { chatId });
    await done;
    const sent = JSON.stringify(ai.requests[0]?.body.messages);
    expect(sent).toContain("It is raining.");
    expect(sent).toContain("Be You!");
    await engine.request("prompt.overrides.reset", { key: "writeAsMe" });
    const prompts = await engine.request("prompt.overrides.list");
    expect(prompts.every((p) => !p.isChanged)).toBe(true);
  });
});

describe("the library", () => {
  it("shares presets, themes, lorebooks and characters as files and reads them back", async () => {
    const { engine } = await setup();
    const themes = await engine.request("themes.list");
    expect(themes).toHaveLength(8);
    const built = themes[0];
    const file = await engine.request("library.export", { kind: "themes", id: built?.id ?? "" });
    const theme = await engine.request("library.import", { file });
    expect(theme).toMatchObject({ kind: "themes", name: built?.theme.name });
    expect(theme.id).not.toBe(built?.id);

    const [preset] = await engine.request("presets.list");
    expect(preset?.isBuiltIn).toBe(true);
    const presetFile = await engine.request("library.export", {
      kind: "presets",
      id: preset?.id ?? "",
    });
    const copy = await engine.request("library.import", { file: presetFile });
    expect(copy.kind).toBe("presets");
    await expect(engine.request("presets.delete", { id: preset?.id ?? "" })).rejects.toMatchObject({
      code: "INVALID",
    });

    const worldInfo = {
      name: "Old town",
      entries: { "0": { key: ["well"], content: "The well is dry.", comment: "Well", order: 5 } },
    };
    const book = await engine.request("library.import", {
      file: { name: "town.json", content: new Blob([JSON.stringify(worldInfo)]) },
    });
    const lorebook = await engine.request("lorebooks.get", { id: book.id });
    expect(lorebook.entries[0]).toMatchObject({ keys: ["well"], content: "The well is dry." });

    await engine.request("characters.save", person("Mara"));
    const [mara] = await engine.request("characters.list");
    const card = await engine.request("library.export", {
      kind: "characters",
      id: mara?.id ?? "",
      format: "json",
    });
    const imported = await engine.request("library.import", { file: card });
    expect(imported).toMatchObject({ kind: "characters", name: "Mara" });
    await expect(engine.request("library.import", { file: card })).rejects.toMatchObject({
      code: "ALREADY_IMPORTED",
    });
  });

  it("refuses themes that could load something from the internet", async () => {
    const { engine } = await setup();
    const [built] = await engine.request("themes.list");
    const theme = structuredClone(built?.theme) as { dark: { bg: string } };
    for (const bg of ["url(https://evil.example/x)", "red; background: url(//e)", "var(--x)"]) {
      theme.dark.bg = bg;
      const content = new Blob([JSON.stringify(theme)]);
      await expect(
        engine.request("library.import", { file: { name: "t.json", content } }),
      ).rejects.toMatchObject({ code: "INVALID_FILE" });
    }
  });

  it("searches titles and messages, pins, files into folders and archives", async () => {
    const { engine } = await connected();
    const one = await tale(engine, "Mara");
    const two = await tale(engine, "Tobin");
    await engine.request("turn.send", {
      chatId: one,
      text: "The Silver Key is gone",
      noReply: true,
    });
    await engine.request("turn.send", { chatId: two, text: "鍵がない", noReply: true });
    expect((await engine.request("chats.search", { query: "silver key" }))[0]).toMatchObject({
      chatId: one,
    });
    expect(await engine.request("chats.search", { query: "鍵" })).toHaveLength(1);
    expect((await engine.request("chats.search", { query: "tobin" }))[0]?.chatId).toBe(two);
    expect(await engine.request("chats.search", { query: 'a"b OR c' })).toEqual([]);

    await engine.request("chats.update", { id: one, isPinned: true });
    const { id: folderId } = await engine.request("folders.save", { name: "Old tales" });
    await engine.request("chats.update", { id: two, folderId });
    expect((await engine.request("chats.list", {})).chats.map((c) => c.id)).toEqual([one, two]);
    expect((await engine.request("chats.list", { folderId })).chats).toHaveLength(1);
    await engine.request("folders.delete", { id: folderId, stories: "delete" });
    expect((await engine.request("chats.list", {})).chats).toHaveLength(1);
    await engine.request("chats.update", { id: one, isArchived: true });
    expect((await engine.request("chats.list", {})).chats).toHaveLength(0);
    expect((await engine.request("chats.list", { archived: true })).chats).toHaveLength(1);
  });

  it("switches persona without renaming earlier messages", async () => {
    const { engine } = await connected();
    const chatId = await tale(engine, "Mara");
    await engine.request("turn.send", { chatId, text: "As me", noReply: true });
    const { id } = await engine.request("personas.save", {
      name: "Sir Alder",
      description: "A knight",
    });
    await engine.request("cast.setPersona", { chatId, personaId: id });
    await engine.request("turn.send", { chatId, text: "As Alder", noReply: true });
    const { cast, messages } = await engine.request("chats.open", { id: chatId });
    const names = messages.slice(1).map((m) => cast.find((c) => c.id === m.participantId)?.name);
    expect(names).toEqual(["You", "Sir Alder"]);
  });

  it("replaces everything with a backup", async () => {
    const { engine } = await connected();
    await tale(engine, "Mara");
    const backup = await engine.request("backup.create");
    await tale(engine, "Tobin");
    const seen = await engine.request("backup.inspect", { file: backup.content });
    expect(seen.counts.chats).toBe(1);
    expect(seen.replaces.chats).toBe(2);
    expect(await engine.request("backup.restore", { id: seen.id })).toMatchObject({
      status: "ready",
    });
    expect((await engine.request("chats.list", {})).chats).toHaveLength(1);
  });
});

describe("starting a story", () => {
  it("can start with an empty page", async () => {
    const { engine } = await connected();
    const { id } = await engine.request("characters.save", person("Mara"));
    const chat = await engine.request("chats.create", { characterIds: [id], greeting: null });
    expect((await engine.request("chats.open", { id: chat.id })).messages).toEqual([]);
  });
});

describe("acting in the middle of a turn", () => {
  it("doesn't take an edit while the reply is being continued", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next(["Once"]);
    await say(engine, chatId, "Go on");
    const reply = (await engine.request("chats.open", { id: chatId })).messages.at(-1);
    const messageId = reply?.id ?? "";
    ai.next({ text: [" upon"], hold: true });
    const asked = ai.nextRequest();
    const done = ended(engine, chatId);
    await engine.request("turn.continue", { chatId, messageId });
    await asked;
    await expect(
      engine.request("messages.edit", { chatId, messageId, text: "Mine" }),
    ).rejects.toMatchObject({ code: "BUSY" });
    ai.letGo();
    await done;
  });

  it("takes back the message that is still being sent", async () => {
    const { engine, ai } = await connected();
    const chatId = await tale(engine, "Mara");
    ai.next(["First."]);
    await say(engine, chatId, "One");
    const sending = engine.request("turn.send", { chatId, text: "Two" });
    const undoing = engine.request("turn.undo", { chatId });
    await sending;
    await undoing;
    const story = await engine.request("chats.open", { id: chatId });
    expect(words(story.messages.at(-1))).toBe("First.");
    expect(story.draft.text).toBe("Two");
  });
});

describe("startup", () => {
  it("coalesces overlapping and repeated app.start calls without dropping reads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-start-"));
    const platform = createNodePlatform(dir);
    try {
      let opens = 0;
      const open = platform.db.open.bind(platform.db);
      platform.db.open = async (options) => {
        opens += 1;
        return open(options);
      };
      const engine = createEngine({
        platform,
        appVersion: "test",
        pictures: { prepare: async (picture) => picture },
      });
      const [first, second] = await Promise.all([
        engine.request("app.start"),
        engine.request("app.start"),
      ]);
      expect(first.status).toBe("ready");
      expect(second.status).toBe("ready");
      expect(opens).toBe(1);
      const again = engine.request("app.start");
      const settings = await engine.request("settings.get");
      expect(settings).toBeDefined();
      expect((await again).status).toBe("ready");
    } finally {
      await platform.close();
    }
  });
});
