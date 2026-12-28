import { defineAddon } from "@thelazyinn/sdk";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { TalkLine } from "../src/index.js";
import { cutLines, readLines, storyText } from "../src/speech/talk-lines.js";
import { person, words } from "./engine-setup.js";
import { bytesOf, LISTS, pcm, rig } from "./speech-setup.js";
import { testSandbox } from "./test-sandbox.js";

const names = { own: ["Mara Voss", "Mara"], others: ["Tom"], noises: ["<laugh>"] };

describe("reading a spoken reply", () => {
  it("tells the narrator, the feeling and the words apart", () => {
    const lines = readLines(
      'Scene: Rain hits the glass.\nMara: [tired and warm] "You\'re late. <laugh>" *smiles*\n',
      false,
      names,
    );
    expect(lines).toEqual([
      {
        isNarrator: true,
        shown: "Rain hits the glass.",
        spoken: "Rain hits the glass.",
        feeling: "",
        cues: [],
      },
      {
        isNarrator: false,
        shown: "You're late.",
        spoken: "You're late. <laugh>",
        feeling: "tired and warm",
        cues: [],
      },
    ]);
    expect(storyText(lines)).toBe('Rain hits the glass.\n\n"You\'re late."');
  });

  it("waits for the end of a line, and takes the rest when the reply is done", () => {
    expect(readLines("Scene: Dark.\nMara: Who is", false, names)).toHaveLength(1);
    expect(readLines("Scene: Dark.\nMara: Who is", true, names)).toHaveLength(2);
  });

  it("reads a reply without names, keeps colons, and stops where someone else would talk", () => {
    expect(readLines("I said one thing: run.\nTom: No!\nMara: Yes.", true, names)).toMatchObject([
      { isNarrator: false, shown: "I said one thing: run." },
    ]);
  });

  it("puts a feeling on its own line with the words that follow", () => {
    expect(readLines("[whispering]\nMara: Hush.", true, names)).toMatchObject([
      { shown: "Hush.", feeling: "whispering" },
    ]);
  });

  it("keeps only what was heard", () => {
    const lines = readLines("Scene: Dark.\nMara: Who is there, now?", true, names);
    expect(storyText(cutLines(lines, 1, 6) ?? [])).toBe('Dark.\n\n"Who is\u2014"');
    expect(storyText(cutLines(lines, 1, 13) ?? [])).toBe('Dark.\n\n"Who is there\u2014"');
    expect(storyText(cutLines(lines, 1, 99) ?? [])).toBe('Dark.\n\n"Who is there, now?"');
    expect(storyText(cutLines(lines, 1, 0) ?? [])).toBe("Dark.");
    expect(cutLines(lines, 0, 0)).toBeNull();
  });
});

async function hear(lines: ReadableStream<TalkLine>): Promise<TalkLine[]> {
  const all: TalkLine[] = [];
  const reader = lines.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    await bytesOf(next.value.sound);
    all.push(next.value);
  }
  return all;
}

type Rig = Awaited<ReturnType<typeof rig>>;
const texts = async ({ engine }: Rig, chatId: string) =>
  (await engine.request("messages.page", { chatId })).messages.map(words);
/** What the model was asked, leaving out the questions about voices. */
const asked = ({ ai }: Rig, at: number) =>
  ai.requests
    .map(({ body }) => JSON.stringify(body.messages))
    .filter((said) => !said.includes("Which voice suits"))[at];
/** Going into voice mode finds voices first. */
const open = async (s: Rig, greeting = "Hello.") => {
  const { chatId } = await s.story(greeting);
  s.ai.next(["voice1: bob"]);
  await s.engine.request("talk.open", { chatId });
  return chatId;
};

describe("voice mode", () => {
  it("answers in lines, each with the voice of who speaks", async () => {
    const s = await rig();
    const { chatId, characterId } = await s.story("Hello.");
    const story = { kind: "story" as const, id: chatId };
    const mara = { kind: "character" as const, id: characterId };
    await s.engine.request("speech.setVoice", { owner: story, voice: "ann" });
    await s.engine.request("speech.setVoice", { owner: mara, voice: "bob" });
    s.ai.next(["Scene: Rain hits ", "the glass.\nMara: [warm] Come", " in."]);
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Hi" }));
    expect(lines).toMatchObject([
      { participantId: null, text: "Rain hits the glass." },
      { participantId: expect.any(String), text: "Come in." },
    ]);
    expect(s.sent.map(({ body }) => [body.voice, body.input])).toEqual([
      ["ann", "Rain hits the glass."],
      ["bob", "Come in."],
    ]);
    expect(await texts(s, chatId)).toEqual(["Hello.", "Hi", 'Rain hits the glass.\n\n"Come in."']);
    expect(asked(s, 0)).toContain("live spoken story");
    expect(asked(s, 0)).not.toContain("Point of view");
  });

  it("knows a character by the nickname the model was told", async () => {
    const s = await rig();
    const { id } = await s.engine.request("characters.save", {
      ...person("Captain Ilsabet Quill"),
      nickname: "The Quill",
      greetings: ["Hello."],
    });
    const { id: chatId } = await s.engine.request("chats.create", { characterIds: [id] });
    const owner = { kind: "character" as const, id };
    await s.engine.request("speech.setVoice", { owner, voice: "bob" });
    s.ai.next(["The Quill: [dry] Come in."]);
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Hi" }));
    expect(lines).toMatchObject([{ text: "Come in." }]);
  });

  it("leaves a typed draft alone", async () => {
    const s = await rig();
    const chatId = await open(s);
    await s.store.batch([
      {
        sql: "INSERT INTO drafts (chatId, text, fileHashesJson, updatedAt) VALUES (?, 'Typed', '[]', 1)",
        params: [chatId],
      },
    ]);
    s.ai.next(["Mara: Come in."]);
    await hear(await s.engine.request("talk.say", { chatId, text: "Hi" }));
    expect(await s.store.all("SELECT text FROM drafts")).toEqual([{ text: "Typed" }]);
  });

  it("finds a voice that suits a character, and keeps it", async () => {
    const s = await rig();
    const chatId = await open(s);
    const { people } = (await s.engine.request("speech.cast", { chatId })) ?? {};
    expect(people).toMatchObject([{ name: "Mara", voice: "bob", isChosen: false }]);
    await s.engine.request("talk.open", { chatId });
    expect(s.ai.requests).toHaveLength(1);
  });

  it("speaks the first line while the rest is still being written", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next({ text: ["Scene: Dark.\nMara: Who"], hold: true });
    const reader = (await s.engine.request("talk.say", { chatId, text: "Hi" })).getReader();
    expect((await reader.read()).value).toMatchObject({ text: "Dark." });
    s.ai.letGo();
    expect((await reader.read()).value).toMatchObject({ text: "Who" });
    expect((await reader.read()).done).toBe(true);
  });

  it("leaves the narrator out when they are off", async () => {
    const s = await rig();
    const chatId = await open(s);
    await s.engine.request("settings.set", { talkNarrator: false });
    s.ai.next(["Scene: Dark.\nMara: Hm."]);
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Hi" }));
    expect(lines.map(({ text }) => text)).toEqual(["Hm."]);
    expect((await texts(s, chatId)).at(-1)).toBe('"Hm."');
    expect(asked(s, 0)).toContain("live spoken conversation");
  });

  it("keeps what was heard when the person cuts in, and tells the model", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next(["Mara: The bridge is gone, so stay."]);
    const reader = (await s.engine.request("talk.say", { chatId, text: "Hi" })).getReader();
    const line = (await reader.read()).value;
    await s.engine.request("talk.cut", { chatId, line: line?.id, heard: 18 });
    expect((await texts(s, chatId)).at(-1)).toBe('"The bridge is gone\u2014"');
    s.ai.next(["Mara: Fine."]);
    await hear(await s.engine.request("talk.say", { chatId, text: "Wait." }));
    expect(asked(s, 1)).toContain("The bridge is gone\u2014");
    expect(asked(s, 1)).not.toContain("so stay");
  });

  it("stops a reply that is still being written, and drops what nobody heard", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next({ text: ["Scene: Dark.\nMara: Who"], hold: true });
    await s.engine.request("talk.say", { chatId, text: "Hi" });
    await s.engine.request("talk.cut", { chatId });
    s.ai.letGo();
    expect(await texts(s, chatId)).toEqual(["Hello.", "Hi"]);
  });

  it("lets others in a group speak up, and then stops", async () => {
    const s = await rig();
    const ids = [];
    for (const name of ["Mara", "Tom"]) {
      ids.push((await s.engine.request("characters.save", person(name))).id);
    }
    const { id: chatId } = await s.engine.request("chats.create", { characterIds: ids });
    const mara = await s.store.one<{ id: string }>(
      "SELECT id FROM chat_participants WHERE chatId = ? AND name = 'Mara'",
      [chatId],
    );
    s.ai.next(["voice1: bob\nvoice2: bob"]);
    await s.engine.request("talk.open", { chatId });
    s.ai.next(["Mara: Ask Tom."], ["next: Tom"], ["Tom: No idea."]);
    const lines = await hear(
      await s.engine.request("talk.say", { chatId, text: "Who did it?", speakerId: mara?.id }),
    );
    expect(lines.map(({ text }) => text)).toEqual(["Ask Tom.", "No idea."]);
    expect(new Set(lines.map(({ participantId }) => participantId)).size).toBe(2);
    expect(new Set(s.sent.map(({ body }) => body.voice)).size).toBe(2);
  });

  it("leaves it at one answer where the story wants that", async () => {
    const s = await rig();
    const ids = [];
    for (const name of ["Mara", "Tom"]) {
      ids.push((await s.engine.request("characters.save", person(name))).id);
    }
    const { id: chatId } = await s.engine.request("chats.create", { characterIds: ids });
    await s.engine.request("chats.update", { id: chatId, own: { groupReplies: "one" } });
    s.ai.next(["voice1: bob\nvoice2: ann"]);
    await s.engine.request("talk.open", { chatId });
    s.ai.next(["speaker: Mara"], ["Mara: Ask Tom."]);
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Who?" }));
    expect(lines).toHaveLength(1);
    expect(s.ai.requests).toHaveLength(3);
  });

  it("says why there is no answer", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next({ status: 401, body: "{}" });
    const lines = await s.engine.request("talk.say", { chatId, text: "Hi" });
    await expect(hear(lines)).rejects.toMatchObject({ code: "KEY_REFUSED" });
  });

  it("hands over the time of each word where the service sends it", async () => {
    const list = "https://openrouter.ai/api/v1/audio/speech/models";
    const before = LISTS[list];
    LISTS[list] = {
      data: [
        {
          id: "acme/voice",
          output_modalities: [
            {
              type: "speech",
              supported_parameters: {
                voice: { values: ["ann", "bob"] },
                response_format: { values: ["pcm"] },
                timestamp_granularities: { values: ["word"] },
                stream_format: { values: ["audio", "sse"] },
              },
            },
          ],
        },
      ],
    };
    try {
      const s = await rig();
      const chatId = await open(s);
      s.ai.next(["Mara: Come in."]);
      const events = [
        { type: "speech.audio.delta", audio: "AQACAA==" },
        { type: "speech.timestamps.delta", words: [{ text: "Come", start: 0, end: 0.3 }] },
        { type: "speech.audio.delta", audio: "AwAEAA==" },
      ];
      s.sounds.push(
        () =>
          new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
            headers: { "content-type": "text/event-stream" },
          }),
      );
      const reader = (await s.engine.request("talk.say", { chatId, text: "Hi" })).getReader();
      const sound = (await reader.read()).value?.sound;
      expect(sound && (await bytesOf(sound))).toEqual([1, 0, 2, 0, 3, 0, 4, 0]);
      expect(sound?.words?.()).toEqual([{ text: "Come", start: 0, end: 0.3 }]);
      expect(s.sent[0]?.body).toMatchObject({
        stream_format: "sse",
        timestamp_granularities: ["word"],
      });
    } finally {
      LISTS[list] = before;
    }
  });

  it("waits and tries again when the voice service is busy", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next(["Mara: Hm."]);
    s.sounds.push(
      () => new Response(JSON.stringify({ error: { message: "Slow down" } }), { status: 429 }),
      () => pcm(1, 0),
    );
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Hi" }));
    expect(lines).toHaveLength(1);
  });

  it("isn't confused by a typed reply that an addon is still working on", async () => {
    const sandbox = testSandbox();
    const s = await rig(undefined, undefined, { sandbox });
    let isHolding = false;
    let letGo = () => {};
    const slow = defineAddon({
      register(inn) {
        inn.change.afterReply(async () => {
          if (isHolding) return;
          isHolding = true;
          await new Promise<void>((resolve) => {
            letGo = resolve;
          });
        });
      },
    });
    const manifest = {
      id: "test.slow",
      name: "Slow",
      version: "1.0.0",
      sdkVersion: "^0.3.0",
      worksIn: ["story"],
      permissions: ["story.read"],
    };
    const file = new Blob([
      zipSync({
        "manifest.json": strToU8(JSON.stringify(manifest)),
        "main.js": strToU8(sandbox.add(slow)),
      }) as Uint8Array<ArrayBuffer>,
    ]);
    const { id } = await s.engine.request("addons.inspect", { file });
    await s.engine.request("addons.install", { id });
    const chatId = await open(s);
    s.ai.next(["Typed."]);
    await s.engine.request("turn.send", { chatId, text: "Hi" });
    await expect.poll(() => isHolding).toBe(true);
    s.ai.next(["Mara: Spoken."]);
    const saying = s.engine.request("talk.say", { chatId, text: "Now aloud." });
    await expect
      .poll(async () => (await s.engine.request("chats.open", { id: chatId })).turn?.stage)
      .toBe("addons");
    letGo();
    expect(await hear(await saying)).toMatchObject([{ text: "Spoken." }]);
    expect(await texts(s, chatId)).toEqual(["Hello.", "Hi", "Typed.", "Now aloud.", '"Spoken."']);
  });

  it("stops a typed reply that is still being written when the person speaks", async () => {
    const s = await rig();
    const chatId = await open(s);
    s.ai.next({ text: ["Once upon"], hold: true }, ["Mara: Yes?"]);
    await s.engine.request("turn.send", { chatId, text: "Hi" });
    await expect.poll(() => asked(s, 0)).toBeDefined();
    const lines = await hear(await s.engine.request("talk.say", { chatId, text: "Wait." }));
    s.ai.letGo();
    expect(lines).toMatchObject([{ text: "Yes?" }]);
  });

  it("has nobody else speak once a voice failed", async () => {
    const s = await rig();
    const ids = [];
    for (const name of ["Mara", "Tom"]) {
      ids.push((await s.engine.request("characters.save", person(name))).id);
    }
    const { id: chatId } = await s.engine.request("chats.create", { characterIds: ids });
    const { cast } = await s.engine.request("chats.open", { id: chatId });
    s.ai.next(["voice1: bob\nvoice2: ann"]);
    await s.engine.request("talk.open", { chatId });
    s.sounds.push(async () => {
      // By then it is being decided whether Tom answers.
      await expect.poll(() => s.ai.requests.length).toBe(3);
      return new Response("{}", { status: 401 });
    });
    s.ai.next(["Mara: Ask Tom."], { text: ["next: Tom"], hold: true });
    const speakerId = cast.find(({ name }) => name === "Mara")?.id;
    const lines = await s.engine.request("talk.say", { chatId, text: "Who?", speakerId });
    await expect(hear(lines)).rejects.toMatchObject({ code: "KEY_REFUSED" });
    await expect
      .poll(() => s.store.one("SELECT outcome FROM usage_log WHERE purpose = 'speaker'"))
      .toEqual({ outcome: "stopped" });
    s.ai.letGo();
  });
});
