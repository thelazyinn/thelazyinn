import { describe, expect, it } from "vitest";
import type { Store } from "../src/db/store.js";
import { voiceFromId } from "../src/speech/voices.js";
import { ended } from "./engine-setup.js";
import { bytesOf, cleanups, GOOGLE_VOICES, LISTS, listen, rig } from "./speech-setup.js";

const usage = (store: Store) =>
  store.all<Record<string, unknown>>(
    "SELECT purpose, outcome, amount, unit, costUsd, costSource FROM usage_log ORDER BY createdAt",
  );

describe("reading a message aloud", () => {
  it("sends clean words, plays raw sound and notes what it cost", async () => {
    const s = await rig();
    const { messageId } = await s.story('*She looks up.* "Come in."');
    const [sound] = await listen(await s.engine.request("speech.read", { messageId }));
    expect(sound).toMatchObject({ kind: "pcm", rate: 24_000, channels: 1 });
    expect(s.sent[0]).toMatchObject({
      url: "https://openrouter.ai/api/v1/audio/speech",
      body: {
        model: "acme/voice",
        input: 'She looks up. "Come in."',
        voice: "ann",
        response_format: "pcm",
      },
    });
    const [row] = await usage(s.store);
    expect(row).toMatchObject({
      purpose: "speech",
      outcome: "complete",
      amount: 24,
      unit: "characters",
      costSource: "estimate",
    });
    expect(row?.costUsd).toBeCloseTo(0.00024);
  });

  it("reads in the voice of who wrote it, or in the narrator's when that is chosen", async () => {
    const s = await rig();
    const { chatId, characterId, messageId } = await s.story("Hello there.");
    const heard = async () => {
      await listen(await s.engine.request("speech.read", { messageId }));
      return s.sent.at(-1)?.body.voice;
    };
    const about = await s.engine.request("speech.about");
    await s.engine.request("settings.set", { speechVoices: { [about?.voiceSet ?? ""]: "bob" } });
    expect(await heard()).toBe("bob");
    const character = { kind: "character" as const, id: characterId };
    await s.engine.request("speech.setVoice", { owner: character, voice: "cleo" });
    expect(await heard()).toBe("cleo");
    const story = { kind: "story" as const, id: chatId };
    await s.engine.request("speech.setVoice", { owner: story, voice: "ann" });
    expect(await heard()).toBe("cleo");
    expect(await s.engine.request("speech.cast", { chatId })).toMatchObject({
      narrator: { voice: "ann", isChosen: true },
      people: [{ name: "Mara", voice: "cleo", isChosen: true }],
      isPerformed: false,
      most: 1,
    });
    await s.engine.request("settings.set", { oneVoice: "narrator" });
    expect(await heard()).toBe("ann");
    await s.engine.request("settings.set", { oneVoice: "character" });
    await s.engine.request("speech.setVoice", { owner: story, voice: null });
    expect(await s.engine.request("speech.voiceOf", story)).toBeNull();
    expect(await heard()).toBe("cleo");
    await s.engine.request("chats.delete", { ids: [chatId] });
    await s.engine.request("characters.delete", { id: characterId });
    expect(await s.store.all("SELECT * FROM voices")).toEqual([]);
  });

  it("asks for the next stretch only when it is wanted, and stops at once", async () => {
    const s = await rig();
    const { messageId } = await s.story("She pours the tea slowly and waits. ".repeat(60));
    const reader = (await s.engine.request("speech.read", { messageId })).getReader();
    const first = await reader.read();
    expect(s.sent).toHaveLength(1);
    await first.value?.bytes.cancel();
    await reader.cancel();
    expect(s.sent).toHaveLength(1);
    expect(await usage(s.store)).toMatchObject([{ outcome: "stopped" }]);
  });

  it("counts a request once when it is stopped while sound is on its way", async () => {
    const s = await rig();
    const { messageId } = await s.story("Hello there.");
    s.sounds.push(
      () =>
        new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(64)) }), {
          headers: { "content-type": "audio/pcm;rate=24000" },
        }),
    );
    const reader = (await s.engine.request("speech.read", { messageId })).getReader();
    const bytes = (await reader.read()).value?.bytes.getReader();
    await bytes?.read();
    const waiting = bytes?.read();
    await bytes?.cancel();
    await waiting;
    await reader.cancel();
    expect(await usage(s.store)).toMatchObject([{ outcome: "stopped" }]);
  });

  it("counts a request that was sent and then lost", async () => {
    const s = await rig();
    const { messageId } = await s.story("Hello there.");
    s.sounds.push(() => Promise.reject(new Error("connection lost")));
    await expect(listen(await s.engine.request("speech.read", { messageId }))).rejects.toThrow();
    expect(await usage(s.store)).toMatchObject([{ outcome: "failed" }]);
  });

  it("says so when only dialogue is read and nobody speaks", async () => {
    const s = await rig();
    await s.engine.request("settings.set", { readOnlyDialogue: true });
    const { messageId } = await s.story("Rain falls on the roof.");
    await expect(
      listen(await s.engine.request("speech.read", { messageId })),
    ).rejects.toMatchObject({ code: "NOTHING_TO_READ" });
    expect(s.sent).toEqual([]);
  });

  it("starts while the reply is still being written and reads all of it once", async () => {
    const s = await rig();
    const { chatId } = await s.story("Hello.");
    s.ai.next({
      text: [
        "The door creaks open and the cold comes in with it. ",
        "Mara looks up and smiles at you.",
      ],
      hold: true,
    });
    const isWriting = new Promise<string>((resolve) => {
      s.engine.on("reply", ({ messageId }) => resolve(messageId));
    });
    const done = ended(s.engine, chatId);
    await s.engine.request("turn.send", { chatId, text: "Hi" });
    const messageId = await isWriting;
    const reader = (await s.engine.request("speech.read", { messageId })).getReader();
    const first = await reader.read();
    expect(first.value?.kind).toBe("pcm");
    if (first.value) await bytesOf(first.value);
    expect(s.sent[0]?.body.input).toBe("The door creaks open and the cold comes in with it.");
    s.ai.letGo();
    await done;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      await bytesOf(next.value);
    }
    expect(s.sent.map(({ body }) => body.input)).toEqual([
      "The door creaks open and the cold comes in with it.",
      "Mara looks up and smiles at you.",
    ]);
  });

  it("reports what the service said when it refuses", async () => {
    const s = await rig();
    const { messageId } = await s.story("Hello.");
    s.sounds.push(
      () => new Response(JSON.stringify({ error: { message: "No credit" } }), { status: 402 }),
    );
    await expect(
      listen(await s.engine.request("speech.read", { messageId })),
    ).rejects.toMatchObject({ code: "NO_CREDIT" });
  });
});

describe("performing a message", () => {
  const PASSAGE = '*She looks up.* "You came back."';
  const script = (more = {}) =>
    JSON.stringify({
      paragraphs: [
        [
          { who: "Narrator", text: "She looks up.", feeling: "" },
          { who: "Mara", text: "You came back.", feeling: "relieved" },
        ],
      ],
      ...more,
    });
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
  const heard = () =>
    new Response(event({ delta: { type: "audio", data: Buffer.from([1, 2]).toString("base64") } }));

  async function stage() {
    const s = await rig("google", "gemini-3.8-flash-tts");
    await s.engine.request("settings.set", { readingStyle: "performed" });
    return { ...s, ...(await s.story(PASSAGE)) };
  }

  it("plays a narrator and a character with feeling, and keeps the voice it picked", async () => {
    const s = await stage();
    s.ai.next([script({ voices: { Mara: "Kore" } })]);
    s.sounds.push(heard, heard);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(s.sent[0]?.body).toMatchObject({
      input: [
        {
          content: [
            { text: "She looks up.", annotations: [{ speaker: "Zephyr" }] },
            { text: "You came back.", annotations: [{ speaker: "Kore", style: "relieved" }] },
          ],
        },
      ],
      generation_config: {
        speech_config: {
          speakers: [
            { speaker: "Zephyr", voice: "Zephyr" },
            { speaker: "Kore", voice: "Kore" },
          ],
        },
      },
    });
    expect(await s.store.all("SELECT voice, isGuess FROM voices")).toEqual([
      { voice: "Kore", isGuess: 1 },
    ]);
    const owner = { kind: "character" as const, id: s.characterId };
    expect(await s.engine.request("speech.voiceOf", owner)).toBeNull();

    // Hearing it again doesn't pay for a second script.
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(s.ai.requests).toHaveLength(1);
    expect((await usage(s.store)).map((row) => row.purpose)).toEqual([
      "script",
      "speech",
      "speech",
    ]);
  });

  it("asks Vertex AI for the same voices in its own way", async () => {
    const s = await rig("google-vertex", "gemini-3.8-flash-tts");
    await s.engine.request("settings.set", { readingStyle: "performed" });
    const { messageId } = await s.story(PASSAGE);
    s.ai.next([script({ voices: { Mara: "Kore" } })]);
    const data = Buffer.from([1, 2, 3, 4]).toString("base64");
    const piece = { candidates: [{ content: { parts: [{ inlineData: { data } }] } }] };
    s.sounds.push(() => new Response(event(piece) + event(piece)));
    const [sound] = await listen(await s.engine.request("speech.read", { messageId }));
    expect(sound).toMatchObject({ kind: "pcm", rate: 24_000 });
    expect(s.sent[0]).toMatchObject({
      url: "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash-tts:streamGenerateContent?alt=sse",
      body: {
        contents: [
          {
            parts: [
              { text: "She looks up.", speechMetadata: { speaker: "Zephyr" } },
              { text: "You came back.", speechMetadata: { speaker: "Kore", style: "relieved" } },
            ],
          },
        ],
        generationConfig: {
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                { speaker: "Zephyr", voiceConfig: { voice: "Zephyr" } },
                { speaker: "Kore", voiceConfig: { voice: "Kore" } },
              ],
            },
          },
        },
      },
    });
  });

  it("reads one story its own way, and the others as the settings say", async () => {
    const s = await stage();
    const { chatId } = s;
    const performs = async (id: string) =>
      (await s.engine.request("speech.cast", { chatId: id }))?.isPerformed;
    const other = await s.story(PASSAGE);
    const own = { readingStyle: "simple", oneVoice: "narrator", voiceLanguage: "fr" } as const;
    await s.engine.request("chats.update", { id: chatId, own });
    await s.engine.request("chats.update", { id: chatId, generation: { temperature: 1.2 } });
    expect(await s.engine.request("chats.open", { id: chatId })).toMatchObject({
      own,
      generation: { temperature: 1.2 },
    });
    expect([await performs(chatId), await performs(other.chatId)]).toEqual([false, true]);

    s.sounds.push(heard);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(s.ai.requests).toEqual([]);

    await s.engine.request("chats.update", { id: chatId, own: {} });
    const { own: left, generation } = await s.engine.request("chats.open", { id: chatId });
    expect([left, generation]).toEqual([{}, { temperature: 1.2 }]);
    expect(await performs(chatId)).toBe(true);
  });

  it("picks again when the narrator is later given the voice it had picked", async () => {
    const s = await stage();
    s.ai.next([script({ voices: { Mara: "Leda" } })]);
    s.sounds.push(heard, heard);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    const story = { kind: "story" as const, id: s.chatId };
    await s.engine.request("speech.setVoice", { owner: story, voice: "Leda" });
    s.ai.next([script({ voices: { Mara: "Kore" } })]);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(s.sent[1]?.body).toMatchObject({
      generation_config: { speech_config: { speakers: [{ voice: "Leda" }, { voice: "Kore" }] } },
    });
  });

  it("shows the voices it picked until they are kept, and picks again for another language", async () => {
    LISTS[GOOGLE_VOICES] = {
      voices: [
        { id: "am-one", display_name: "Abeba", language_code: "am-ET", gender: "FEMALE" },
        { id: "hi-one", display_name: "Asha", language_code: "hi-IN", gender: "female" },
      ],
    };
    cleanups.push(async () => {
      LISTS[GOOGLE_VOICES] = { voices: [] };
    });
    const s = await stage();
    const { chatId, messageId } = s;
    await s.engine.request("settings.set", { voiceLanguage: "hi" });
    expect(await s.engine.request("speech.cast", { chatId })).toMatchObject({
      narrator: { voice: "Zephyr", isChosen: false },
      people: [{ name: "Mara", voice: null }],
      isPerformed: true,
      most: 2,
      pickedFor: null,
    });
    s.ai.next([script({ voices: { Mara: "hi-one" } })]);
    s.sounds.push(heard);
    await listen(await s.engine.request("speech.read", { messageId }));
    const told = JSON.stringify(s.ai.requests[0]?.body);
    expect(told).toContain("Asha");
    expect(told).not.toContain("Abeba");
    expect(await s.engine.request("speech.cast", { chatId })).toMatchObject({
      people: [{ voice: "hi-one", isChosen: false }],
      pickedFor: messageId,
    });
    await s.engine.request("speech.keepCast", { chatId });
    await s.engine.request("settings.set", { voiceLanguage: "en" });
    expect(await s.engine.request("speech.cast", { chatId })).toMatchObject({
      people: [{ voice: null }],
      pickedFor: null,
    });
  });

  it("still speaks for people the story doesn't know when only dialogue is read", async () => {
    const s = await stage();
    await s.engine.request("settings.set", { readOnlyDialogue: true });
    s.ai.next([
      JSON.stringify({
        paragraphs: [
          [
            { who: "Narrator", text: "She looks up." },
            { who: "Guard", text: "You came back." },
          ],
        ],
      }),
    ]);
    s.sounds.push(heard);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(JSON.stringify(s.sent[0]?.body.input)).toContain("You came back.");
    expect(JSON.stringify(s.sent[0]?.body.input)).not.toContain("She looks up.");
  });

  it("writes a new script once someone has a new name", async () => {
    const s = await stage();
    s.ai.next([script({ voices: { Mara: "Kore" } })]);
    s.sounds.push(heard, heard);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    await s.store.batch([
      { sql: "UPDATE chat_participants SET name = 'Vera' WHERE name = 'Mara'", params: [] },
    ]);
    s.ai.next([script().replace("Mara", "Vera")]);
    await listen(await s.engine.request("speech.read", { messageId: s.messageId }));
    expect(JSON.stringify(s.sent.at(-1)?.body.input)).toContain("Kore");
  });

  it("says so when the script can't be used, and can still read simply", async () => {
    const s = await stage();
    s.ai.next(["I'd rather not."]);
    const { messageId } = s;
    await expect(
      listen(await s.engine.request("speech.read", { messageId })),
    ).rejects.toMatchObject({ code: "SCRIPT_FAILED" });
    expect(s.sent).toEqual([]);
    s.sounds.push(heard);
    await listen(await s.engine.request("speech.read", { messageId, isSimple: true }));
    expect(s.sent).toHaveLength(1);
  });
});

describe("what a voice's id says", () => {
  it.each([
    ["Leda", { gender: "female", about: "Youthful" }],
    ["af_heart", { gender: "female", language: "en-US" }],
    ["en_paul_neutral", { language: "en" }],
    ["aura-2-agathe-fr", { language: "fr" }],
    ["Deep_Voice_Man", { gender: "male" }],
    ["Wise_Woman", { gender: "female" }],
    ["alloy", { gender: undefined, language: undefined }],
  ])("%s", (id, expected) => {
    const voice = voiceFromId(id, id);
    expect({ gender: undefined, language: undefined, ...voice }).toMatchObject(expected);
  });
});

describe("each service's way of speaking", () => {
  it("finds the sound inside a WAV file and leaves packed files whole", async () => {
    const s = await rig();
    const { messageId } = await s.story("Hello.");
    const wav = Buffer.alloc(48);
    wav.write("RIFF", 0);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(44_100, 24);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.set([9, 8, 7, 6], 44);
    s.sounds.push(() => new Response(wav, { headers: { "content-type": "audio/wav" } }));
    const reader = (await s.engine.request("speech.read", { messageId })).getReader();
    const { value: sound } = await reader.read();
    expect(sound).toMatchObject({ kind: "pcm", rate: 44_100, channels: 2 });
    expect(sound && (await bytesOf(sound))).toEqual([9, 8, 7, 6]);

    s.sounds.push(
      () =>
        new Response(new Uint8Array([0xff, 0xfb, 1]), {
          headers: { "content-type": "audio/mpeg" },
        }),
    );
    const again = (await s.engine.request("speech.read", { messageId })).getReader();
    expect((await again.read()).value?.kind).toBe("file");
  });

  it("speaks with ElevenLabs, whose voices all models share", async () => {
    const s = await rig("elevenlabs", "eleven_v3");
    expect(await s.engine.request("speech.about")).toMatchObject({
      voiceSet: "elevenlabs",
      cast: 10,
      direction: "brackets",
    });
    expect(await s.engine.request("speech.voices")).toEqual([
      { id: "v1", name: "Rachel", about: "american" },
    ]);
    const { messageId } = await s.story("Hello.");
    await listen(await s.engine.request("speech.read", { messageId }));
    expect(s.sent[0]).toMatchObject({
      url: "https://api.elevenlabs.io/v1/text-to-speech/v1/stream?output_format=pcm_24000",
      body: { model_id: "eleven_v3", text: "Hello." },
    });
  });

  it("speaks with Gemini, whose sound comes in events", async () => {
    const s = await rig("google", "gemini-3.8-flash-tts");
    const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
    const { messageId } = await s.story("Hello.");
    s.sounds.push(
      () =>
        new Response(
          event({
            event_type: "step.delta",
            delta: { type: "audio", data: Buffer.from([5, 6]).toString("base64") },
          }) +
            event({
              event_type: "interaction.completed",
              interaction: { usage: { total_input_tokens: 3, total_output_tokens: 50 } },
            }) +
            "data: [DONE]\n\n",
        ),
    );
    const reader = (await s.engine.request("speech.read", { messageId })).getReader();
    const { value: sound } = await reader.read();
    expect(sound && (await bytesOf(sound))).toEqual([5, 6]);
    expect(s.sent[0]?.body).toMatchObject({
      model: "gemini-3.8-flash-tts",
      store: false,
      generation_config: { speech_config: [{ voice: "Zephyr" }] },
    });
    expect(
      await s.store.one("SELECT inputTokens, outputTokens FROM usage_log WHERE purpose = 'speech'"),
    ).toEqual({ inputTokens: 3, outputTokens: 50 });
  });
});
