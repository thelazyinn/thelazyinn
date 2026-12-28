import { describe, expect, it } from "vitest";
import { Store } from "../src/db/store.js";
import { nodeStateStatement, readNodeState } from "../src/stories/tree.js";
import { connected, say, tale, words } from "./engine-setup.js";

const clock = { now: () => Date.now() };

async function told() {
  const s = await connected();
  const { engine } = s;
  const chatId = await tale(engine, "Mira", "Tobin");
  await say(engine, chatId, "First");
  await say(engine, chatId, "Second");
  await say(engine, chatId, "Third");
  const store = new Store(s.platform.db, clock);
  const { messages } = await engine.request("chats.open", { id: chatId });
  return { ...s, store, chatId, messages };
}

const rows = (store: Store, table: string, chatId: string) =>
  store.all(`SELECT * FROM ${table} WHERE chatId = ?`, [chatId]);

describe("a new story from a message", () => {
  it("holds everything up to that message, and leaves the first story alone", async () => {
    const { engine, store, chatId, messages } = await told();
    await engine.request("chats.update", {
      id: chatId,
      title: "The harbour",
      isPinned: true,
      memoryLimit: 9000,
      own: { readingStyle: "performed" },
    });
    await store.batch([
      {
        sql: `INSERT INTO chat_notes (id, chatId, text, sortOrder, createdAt, updatedAt)
              VALUES ('n', ?, 'It always rains', 0, 1, 1)`,
        params: [chatId],
      },
      {
        sql: `INSERT INTO voices (ownerKind, ownerId, voiceSet, voice, updatedAt)
              VALUES ('story', ?, 'test', 'low', 1)`,
        params: [chatId],
      },
      {
        sql: "INSERT INTO chat_addons (chatId, addonId, isEnabled, updatedAt) VALUES (?, 'dice', 0, 1)",
        params: [chatId],
      },
    ]);
    const mira = (await engine.request("chats.open", { id: chatId })).cast.find(
      (one) => one.name === "Mira",
    );
    await engine.request("cast.update", { chatId, id: mira?.id ?? "", color: "violet" });
    const before = await Promise.all(
      ["messages", "chat_participants", "chat_notes"].map((t) => rows(store, t, chatId)),
    );
    const at = messages[2];
    if (!at) throw new Error("No message");

    const { id } = await engine.request("chats.fork", { chatId, messageId: at.id });

    const first = await engine.request("chats.open", { id: chatId });
    const copy = await engine.request("chats.open", { id });
    expect(copy.messages.map(words)).toEqual(messages.slice(0, 3).map(words));
    expect(copy.messages.map((m) => m.createdAt)).toEqual(
      messages.slice(0, 3).map((m) => m.createdAt),
    );
    expect(copy.title).toBe("The harbour (2)");
    expect(copy).toMatchObject({
      isPinned: false,
      memoryLimit: 9000,
      own: { readingStyle: "performed" },
    });
    expect(copy.cast.map((m) => m.name)).toEqual(first.cast.map((m) => m.name));
    expect(copy.cast.some((m) => first.cast.some((other) => other.id === m.id))).toBe(false);
    expect(copy.cast.find((m) => m.kind === "human")?.id).toBe(copy.activeParticipantId);
    expect(copy.messages[1]?.participantId).toBe(copy.activeParticipantId);
    expect(copy.cast.find((m) => m.name === "Mira")?.color).toBe("violet");
    expect(copy.notes.map((n) => n.text)).toEqual(["It always rains"]);
    expect(await rows(store, "chat_addons", id)).toMatchObject([{ addonId: "dice", isEnabled: 0 }]);
    expect(
      await store.all("SELECT voice FROM voices WHERE ownerKind = 'story' AND ownerId = ?", [id]),
    ).toEqual([{ voice: "low" }]);
    expect(
      await Promise.all(
        ["messages", "chat_participants", "chat_notes"].map((t) => rows(store, t, chatId)),
      ),
    ).toEqual(before);

    const again = await engine.request("chats.fork", { chatId, messageId: at.id });
    expect((await engine.request("chats.open", { id: again.id })).title).toBe("The harbour (3)");
    const third = await engine.request("chats.fork", {
      chatId: id,
      messageId: copy.messages[0]?.id ?? "",
    });
    expect((await engine.request("chats.open", { id: third.id })).title).toBe("The harbour (4)");
  });

  it("goes on by itself, and either story can be deleted", async () => {
    const { engine, chatId, messages } = await told();
    const { id } = await engine.request("chats.fork", { chatId, messageId: messages[2]?.id ?? "" });
    expect(await say(engine, id, "Another way")).toMatchObject({ status: "complete" });
    expect((await engine.request("chats.open", { id })).messages).toHaveLength(5);
    await engine.request("chats.delete", { ids: [chatId] });
    expect((await engine.request("chats.open", { id })).messages).toHaveLength(5);
    expect(await engine.request("chats.search", { query: "Another way" })).toHaveLength(1);
  });

  it("keeps add-on state, pictures and where the AI starts reading, past deleted messages", async () => {
    const { engine, store, chatId, messages } = await told();
    const [, second, third, fourth] = messages;
    if (!second || !third || !fourth) throw new Error("No messages");
    await store.batch([
      nodeStateStatement(store, chatId, second.id, "dice", { hp: 7 }, 1),
      {
        sql: "INSERT INTO files (hash, mimeType, byteSize, createdAt) VALUES ('h', 'image/png', 1, 1)",
      },
      {
        sql: `INSERT INTO pictures (id, hash, chatId, messageId, kind, madeBy, requestJson, writerId, painterId, createdAt)
              VALUES ('p', 'h', ?, ?, 'moment', 'user', '{}', 'w', 'p', 1)`,
        params: [chatId, second.id],
      },
    ]);
    await engine.request("memory.setStart", { chatId, messageId: third.id });
    await engine.request("messages.delete", { chatId, messageId: third.id });

    const { id } = await engine.request("chats.fork", { chatId, messageId: fourth.id });

    const copy = await engine.request("chats.open", { id });
    expect(copy.messages.map(words)).toEqual([messages[0], second, fourth].map(words));
    expect(copy.contextStartId).toBe(copy.messages[2]?.id);
    expect((await readNodeState(store, id, "dice", copy.messages[2]?.id ?? null))?.state).toEqual({
      hp: 7,
    });
    expect(await rows(store, "pictures", id)).toMatchObject([
      { hash: "h", messageId: copy.messages[1]?.id },
    ]);
  });

  it("keeps its own title, unless the story had not begun", async () => {
    const { engine, store, chatId, messages } = await told();
    await store.batch([{ sql: "UPDATE chats SET title = 'Rain' WHERE id = ?", params: [chatId] }]);
    const sources = async (messageId?: string) => {
      const { id } = await engine.request("chats.fork", { chatId, messageId: messageId ?? "" });
      return store.all("SELECT title, titleSource FROM chats WHERE id = ?", [id]);
    };
    expect(await sources(messages[2]?.id)).toEqual([{ title: "Rain (2)", titleSource: "user" }]);
    expect(await sources(messages[0]?.id)).toEqual([{ title: "Rain (3)", titleSource: "auto" }]);
  });

  it("refuses a message that is deleted or in another story", async () => {
    const { engine, chatId, messages } = await told();
    const other = await tale(engine, "Ada");
    const messageId = messages[2]?.id ?? "";
    await expect(engine.request("chats.fork", { chatId: other, messageId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await engine.request("messages.delete", { chatId, messageId });
    await expect(engine.request("chats.fork", { chatId, messageId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
