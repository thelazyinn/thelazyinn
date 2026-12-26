import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cleanUpFiles, Store } from "../src/db/store.js";
import type { PackSound, SoundPack, TalkLine } from "../src/index.js";
import { withoutCues } from "../src/index.js";
import { cutLines, limitCues, readLines, storyText } from "../src/speech/talk-lines.js";
import { bytesOf, rig } from "./speech-setup.js";

const names = { own: ["Mara"], others: ["Tom"], noises: ["<laugh>"] };
const read = (raw: string) => readLines(raw, true, names);
const placed = (raw: string) =>
  read(raw).map(({ shown, cues }) => [shown, ...cues.map(({ at, what }) => `${at} ${what}`)]);

describe("sounds in the text", () => {
  it("are taken out of what is shown and spoken, and know their place", () => {
    const [line] = read("Scene: The door <sfx: heavy door slams | far | loud> shuts behind you.");
    expect(line).toMatchObject({
      shown: "The door shuts behind you.",
      spoken: "The door shuts behind you.",
      cues: [{ what: "heavy door slams", place: "far", loudness: "loud", at: 9 }],
    });
  });

  it.each([
    ["Mara: [warm] Hush. <sfx: owl hoots>", [["Hush.", "5 owl hoots"]]],
    ['Mara: "Hush <sfx: owl hoots>."', [["Hush.", "4 owl hoots"]]],
    ['<sfx: owl hoots> Mara: [warm] "Hush."', [["Hush.", "0 owl hoots"]]],
    ['Mara: <sfx: owl hoots> [warm] "Hush."', [["Hush.", "0 owl hoots"]]],
    ["Mara: Hush. *sits <sfx: chair creaks>* Now.", [["Hush. Now.", "6 chair creaks"]]],
    ["<sfx: owl hoots>\nMara: Hush.", [["Hush.", "0 owl hoots"]]],
    ["Mara: Hush.\n<sfx: owl hoots>", [["Hush.", "5 owl hoots"]]],
    ["Mara: One <sfx: a> <sfx: b> two.", [["One two.", "4 a", "4 b"]]],
    ["Mara: Hush <sfx: > now.", [["Hush now."]]],
  ])("%j", (raw, lines) => {
    expect(placed(raw)).toEqual(lines);
  });

  it("stay in the story's text, which reads the same without them", () => {
    const lines = read(
      "Scene: A door <sfx: door slams | behind wall> shuts.\nMara: Hush.<sfx: owl>",
    );
    const text = storyText(lines);
    expect(text).toBe('A door <sfx: door slams | behind wall> shuts.\n\n"Hush.<sfx: owl>"');
    expect(withoutCues(text)).toBe('A door shuts.\n\n"Hush."');
    expect(placed(text)).toEqual([
      ["A door shuts.", "7 door slams"],
      ["Hush.", "5 owl"],
    ]);
  });

  it("are left out after the second, and when nobody heard them", () => {
    const lines = read("Scene: One <sfx: a> two.\nMara: Three <sfx: b> four <sfx: c> five.");
    expect(limitCues(lines, 2).map(({ cues }) => cues.map(({ what }) => what))).toEqual([
      ["a"],
      ["b"],
    ]);
    expect(storyText(cutLines(lines, 1, 10) ?? [])).toBe(
      'One <sfx: a> two.\n\n"Three <sfx: b> four\u2014"',
    );
  });

  it.each([
    "Mara: *in a tense whisper* Stay.",
    "Mara: _in a tense whisper_ Stay.",
    "**Mara:** *in a tense whisper* Stay.",
    "Mara: `in a tense whisper` Stay.",
    'Mara: "[in a tense whisper] Stay."',
    "Mara (in a tense whisper): Stay.",
    "Mara [in a tense whisper]: Stay.",
    "Mara: **[in a tense whisper]** Stay.",
    'Mara: *in a tense whisper* "Stay."',
  ])("a direction for the voice is never said: %s", (raw) => {
    expect(read(raw)).toMatchObject([
      { shown: "Stay.", spoken: "Stay.", feeling: "in a tense whisper" },
    ]);
  });

  it.each([
    ["Mara: *Never* do that.", "Never do that."],
    ["Mara: **Stay.**", "Stay."],
    ["Mara: *Stay here.*", "Stay here."],
    ["Mara: I **love** it.", "I love it."],
    ["Mara: *The king* is dead.", "The king is dead."],
    ["Mara: _never ever_ do that.", "never ever do that."],
    ["Mara: *please* don't go.", "please don't go."],
    ["Mara: *That is what* I want.", "That is what I want."],
    ["Mara: *Stay here.* *Now.*", "Stay here. Now."],
    ["Mara: *Stay here.* Now.", "Stay here. Now."],
  ])("words that are only marked are still said: %s", (raw, shown) => {
    expect(read(raw)).toMatchObject([{ shown, feeling: "" }]);
  });

  it("what a character does on a line of its own is not said", () => {
    expect(read("*She leans in closer.*\nMara: Hello.")).toMatchObject([{ shown: "Hello." }]);
  });

  it.each(["Mara: *<laugh>* Fine.", "Mara: <laugh> Fine."])("keeps the noise in %s", (raw) => {
    expect(read(raw)).toMatchObject([{ shown: "Fine.", spoken: "<laugh> Fine.", feeling: "" }]);
  });

  it.each([
    ["The door slams.<sfx: door slams> Then silence.", "The door slams. Then silence."],
    ["One <sfx: a> <sfx: b> two.", "One two."],
    ["<sfx: a> Two.", "Two."],
    ['He nods. "<sfx: a> Hush."', 'He nods. "Hush."'],
    ['"Hush."<sfx: a> He nods.', '"Hush." He nods.'],
    [storyText(read("Mara: Hush <sfx: owl>.")), '"Hush."'],
  ])("leave the words around them as they were: %s", (raw, shown) => {
    expect(withoutCues(raw)).toBe(shown);
  });

  it("are left out when the reply ended in the middle of one", () => {
    expect(placed("Mara: Hush now. <sfx: heavy doo")).toEqual([["Hush now."]]);
    expect(placed("Mara: Hush now. <sf")).toEqual([["Hush now."]]);
    expect(placed("Mara: Hush <3")).toEqual([["Hush <3"]]);
  });

  it("are hidden while they arrive, and nothing shown before moves", () => {
    const whole = "A door <sfx: door slams | far> shuts <3 here.";
    let before = "";
    for (let at = 1; at <= whole.length; at += 1) {
      const now = withoutCues(whole.slice(0, at), true);
      expect(now.startsWith(before)).toBe(true);
      expect(now).not.toContain("sfx");
      before = now;
    }
    expect(before).toBe("A door shuts <3 here.");
  });
});

const ADDRESS = "https://sounds.test";
const bytes = (id: string) => new TextEncoder().encode(`sound ${id}`);
const sound = (
  id: string,
  line: string,
  kind: PackSound["kind"],
  sections: PackSound["sections"],
): PackSound => ({
  id,
  line,
  kind,
  sections,
  size: bytes(id).length,
  hash: createHash("sha256").update(bytes(id)).digest("hex"),
});
const RAIN = { ...sound("1", "steady rain", "background", ["basics"]), isWeather: true };
const TRAFFIC = sound("2", "city traffic", "background", ["modern"]);
const DOOR = sound("3", "heavy wooden door slams", "effect", ["home", "old"]);
const PHONE = sound("4", "phone rings", "effect", ["modern"]);
const ALL = [RAIN, TRAFFIC, DOOR, PHONE];
const pack: SoundPack = { format: "lazyinn-sounds/1", sounds: ALL };

async function withSounds(more: PackSound[] = []) {
  const s = await rig("openrouter", "acme/voice", {
    sounds: { address: ADDRESS, load: async () => ({ ...pack, sounds: [...more, ...ALL] }) },
  });
  const fetched: string[] = [];
  for (const { id, hash } of ALL) {
    s.served.set(`${ADDRESS}/${hash}.ogg`, () => {
      fetched.push(id);
      return new Response(bytes(id));
    });
  }
  await s.engine.request("settings.set", {
    decisionModel: { connectionId: s.voiceId, modelId: "t/chooser" },
    talkSoundscape: true,
  });
  return { ...s, fetched };
}
type Rig = Awaited<ReturnType<typeof withSounds>>;

async function talk({ engine }: Rig, chatId: string) {
  const all: TalkLine[] = [];
  const reader = (await engine.request("talk.say", { chatId, text: "Hi" })).getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    await bytesOf(next.value.sound);
    all.push(next.value);
  }
  return all;
}
const scene = async ({ engine }: Rig, chatId: string) =>
  (await engine.request("sounds.scene", { chatId })).sounds.map(({ id }) => id);

describe("sounds in voice mode", () => {
  it("plays what the writer asked for, chosen from the sounds that fit the story", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    const offered: string[][] = [];
    s.chooser.choose = (questions) => {
      if (questions.modern) return { home: "yes", modern: "no", old: "yes", dark: "no" };
      if (questions.effect) offered.push(Object.keys(questions.effect.criteria));
      return questions.effect ? { effect: DOOR.id } : {};
    };
    s.ai.next(["Scene: The door <sfx: big door bangs shut | far> shuts.\n", "Mara: Hush."]);
    const [first, second] = await talk(s, chatId);
    expect(first).toMatchObject({ text: "The door shuts.", cues: [{ at: 9, place: "far" }] });
    const heard = await first?.cues[0]?.effect;
    expect(heard?.id).toBe(DOOR.id);
    expect(await heard?.file.text()).toBe("sound 3");
    expect(second?.cues).toEqual([]);
    expect(offered).toEqual([[DOOR.id, "nothing"]]);
    const { messages } = await s.engine.request("messages.page", { chatId });
    expect(JSON.stringify(messages.at(-1)?.parts)).toContain("<sfx: big door bangs shut | far>");
    expect(JSON.stringify(s.ai.requests.at(-1)?.body.messages)).toContain("sound effects");
    const { own } = await s.engine.request("chats.open", { id: chatId });
    expect(own.soundSections).toEqual(["home", "old"]);
    const { content } = await s.engine.request("chats.export", { id: chatId, format: "markdown" });
    const file = await new Response(content).text();
    expect(file).toContain("The door shuts.");
    expect(file).not.toContain("sfx");
  });

  it("plays a sound that stands alone after the last words", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    s.chooser.choose = ({ effect }) => (effect ? { effect: DOOR.id } : {});
    s.ai.next(["Mara: Hush now.\n", "<sfx: door bangs>"]);
    const [line] = await talk(s, chatId);
    expect(line).toMatchObject({ text: "Hush now.", cues: [] });
    const late = await line?.lateCues;
    expect(late).toMatchObject([{ at: 9 }]);
    expect((await late?.[0]?.effect)?.id).toBe(DOOR.id);
  });

  it("says after which reply a background belongs, and the lines say which reply they are", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    s.chooser.choose = ({ place }) =>
      place ? { place: "nothing", weather: RAIN.id, near: "nothing" } : {};
    s.ai.next(["Mara: Come outside."]);
    const [line] = await talk(s, chatId);
    await expect.poll(() => scene(s, chatId)).toEqual([RAIN.id]);
    const { after } = await s.engine.request("sounds.scene", { chatId });
    const { messages } = await s.engine.request("messages.page", { chatId });
    expect(after).toBe(messages.at(-1)?.id);
    expect(await line?.messageId).toBe(after);
    await s.engine.request("settings.set", { backgroundLevel: "off" });
    await s.engine.request("sounds.look", { chatId });
    expect(await s.engine.request("sounds.scene", { chatId })).toEqual({ after: null, sounds: [] });
  });

  it("stays silent when nothing fits, and when a file is not what was published", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    s.chooser.choose = ({ effect }) => (effect ? { effect: "nothing" } : {});
    s.ai.next(["Mara: Hush <sfx: dragon roars> now."]);
    expect(await (await talk(s, chatId))[0]?.cues[0]?.effect).toBeNull();
    s.served.set(`${ADDRESS}/${DOOR.hash}.ogg`, () => new Response("something else"));
    s.ai.next(["Mara: Hush <sfx: heavy wooden door slams> now."]);
    expect(await (await talk(s, chatId))[0]?.cues[0]?.effect).toBeNull();
    expect(await s.platform.files.list()).toEqual([]);
  });

  it("asks for no sounds without a decision model, and never asks another model instead", async () => {
    const s = await withSounds();
    await s.engine.request("settings.set", { decisionModel: null });
    const { chatId } = await s.story("An old inn.");
    s.ai.next(["voice1: bob"], ["Mara: Hush <sfx: heavy wooden door slams> now."]);
    const lines = await talk(s, chatId);
    expect(lines).toMatchObject([{ text: "Hush now.", cues: [] }]);
    expect(JSON.stringify(s.ai.requests.at(-1)?.body.messages)).not.toContain("sound effects");
    expect(s.fetched).toEqual([]);
  });

  it("follows the story with its background, and keeps it when nobody answers", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("Rain on the roof.");
    const states: string[] = [];
    s.chooser.choose = ({ place }, state) => {
      if (place) states.push(state);
      return place ? { place: "nothing", weather: RAIN.id, near: "nothing" } : {};
    };
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([RAIN.id]);
    await s.engine.request("sounds.look", { chatId });
    expect(states).toHaveLength(1);
    s.chooser.choose = ({ place }, state) => {
      if (place) states.push(state);
      throw new Error("The service is down");
    };
    await s.engine.request("turn.send", { chatId, text: "I go out.", noReply: true });
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([RAIN.id]);
    expect(states).toHaveLength(2);
    expect(states.at(-1)).toContain("so far: steady rain");
    await s.engine.request("settings.set", { backgroundLevel: "off" });
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([]);
  });
});

describe("a reply with sounds in the chat", () => {
  it("doesn't keep half a tag when it reaches its length limit", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    s.ai.next({ text: ["A door shuts. ", "<sfx: heavy doo"], finish: "length" });
    await s.engine.request("turn.send", { chatId, text: "Hi" });
    await expect
      .poll(async () => {
        const { messages } = await s.engine.request("messages.page", { chatId });
        const last = messages.at(-1);
        return last?.status === "stopped" && last.parts;
      })
      .toEqual([{ type: "text", text: "A door shuts." }]);
  });

  it("writes for the person without a tag, also while it arrives", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    let box = "";
    s.engine.on("draft", ({ start, piece }) => {
      box = box.slice(0, start) + piece;
      expect(box).not.toContain("<");
    });
    const ended = new Promise((resolve) => s.engine.on("turn", resolve));
    s.ai.next(["I go <sfx: door"]);
    await s.engine.request("turn.writeAsMe", { chatId });
    await expect.poll(() => box.trim()).toBe("I go");
    await ended;
  });
});

describe("what the decision model leaves open", () => {
  it("keeps the background it said nothing about", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("Rain on the roof.");
    s.chooser.choose = ({ place }) => (place ? { place: "nothing", weather: RAIN.id } : {});
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([RAIN.id]);
    s.chooser.choose = ({ place }) => (place ? { place: TRAFFIC.id } : {});
    await s.engine.request("turn.send", { chatId, text: "I go out.", noReply: true });
    await s.engine.request("sounds.look", { chatId });
    expect((await scene(s, chatId)).sort()).toEqual([RAIN.id, TRAFFIC.id]);
  });

  it("looks for the weather apart from the place", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("Rain on the roof.");
    const offered: Record<string, string[]> = {};
    s.chooser.choose = (questions) => {
      if (!questions.place) return {};
      for (const [name, { criteria }] of Object.entries(questions)) {
        offered[name] = Object.keys(criteria);
      }
      return {};
    };
    await s.engine.request("sounds.look", { chatId });
    expect(offered).toEqual({
      place: [TRAFFIC.id, "nothing"],
      weather: [RAIN.id, "nothing"],
      near: [TRAFFIC.id, "nothing"],
    });
  });

  it("asks again for an effect it didn't answer", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("An old inn.");
    s.chooser.choose = () => ({});
    s.ai.next(["Mara: Hush <sfx: door bangs> now."], ["Mara: Hush <sfx: door bangs> now."]);
    expect(await (await talk(s, chatId))[0]?.cues[0]?.effect).toBeNull();
    s.chooser.choose = ({ effect }) => (effect ? { effect: DOOR.id } : {});
    expect((await (await talk(s, chatId))[0]?.cues[0]?.effect)?.id).toBe(DOOR.id);
  });

  it("asks in parts when there are more recordings than a model takes at once", async () => {
    const many = Array.from({ length: 300 }, (_, at) =>
      sound(`n${at}`, `noise ${at}`, "effect", ["basics"]),
    );
    const s = await withSounds(many);
    const { chatId } = await s.story("An old inn.");
    let knowsDoor = true;
    s.chooser.choose = (questions) =>
      Object.fromEntries(
        Object.entries(questions).map(([name, { criteria }]) => {
          const ids = Object.keys(criteria);
          if (ids.length > 255) throw new Error("Too many choices");
          if (!knowsDoor || questions.home) return [name, "nothing"];
          if (ids.includes(DOOR.id)) return [name, { choice: DOOR.id, confidence: 0.9 }];
          return [name, { choice: ids[0] ?? "", confidence: 0.4 }];
        }),
      );
    await s.engine.request("chats.update", { id: chatId, own: { soundSections: ["old"] } });
    s.ai.next(["Mara: Hush <sfx: door bangs> now."], ["Mara: Hush <sfx: gate bangs> now."]);
    expect((await (await talk(s, chatId))[0]?.cues[0]?.effect)?.id).toBe(DOOR.id);
    knowsDoor = false;
    expect(await (await talk(s, chatId))[0]?.cues[0]?.effect).toBeNull();
  });

  it("knows which kinds fit a story, also those turned on later", async () => {
    const s = await withSounds();
    const { chatId } = await s.story("A city.");
    await s.engine.request("settings.set", { soundSections: ["home"] });
    s.chooser.choose = (questions) => {
      if (questions.home) return { home: "yes", modern: "yes", old: "no", dark: "no" };
      return questions.place ? { place: TRAFFIC.id, weather: "nothing", near: "nothing" } : {};
    };
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([]);
    await s.engine.request("settings.set", { soundSections: ["home", "modern"] });
    await s.engine.request("sounds.look", { chatId });
    expect(await scene(s, chatId)).toEqual([TRAFFIC.id]);
  });
});

describe("sounds on this device", () => {
  /** A file that arrives when `send` is called, or fails when nobody wants it any more. */
  const slow = (s: Rig, { id, hash }: PackSound) => {
    let isSent = false;
    let send = () => {};
    const asked = new Promise<void>((resolve) => {
      s.served.set(`${ADDRESS}/${hash}.ogg`, (signal) => {
        resolve();
        return new Promise((answer, fail) => {
          send = () => answer(new Response(bytes(id)));
          if (isSent) send();
          signal?.addEventListener("abort", () => fail(signal.reason));
        });
      });
    });
    return {
      asked,
      send: () => {
        isSent = true;
        send();
      },
    };
  };

  it("still arrive for the story when the download they came with is stopped", async () => {
    const s = await withSounds();
    const rain = slow(s, RAIN);
    const all = s.engine.request("sounds.download", { sections: [] });
    await rain.asked;
    const heard = s.engine.request("sounds.file", { id: RAIN.id });
    await s.engine.request("sounds.stop");
    await all;
    rain.send();
    expect(await (await heard)?.text()).toBe("sound 1");
  });

  it("don't hold up a stop, and don't come back after they were removed", async () => {
    const s = await withSounds();
    const rain = slow(s, RAIN);
    const heard = s.engine.request("sounds.file", { id: RAIN.id }).catch(() => "gone");
    await rain.asked;
    const all = s.engine.request("sounds.download", { sections: [] });
    await s.engine.request("sounds.stop");
    await all;
    await s.engine.request("sounds.remove");
    rain.send();
    expect(await heard).toBe("gone");
    expect(await s.platform.files.list()).toEqual([]);
  });

  it("arrive whole on Android, where a reply is text unless bytes are asked for", async () => {
    const recording = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0xff, 0xc3, 0x28, 0x80]);
    const hash = createHash("sha256").update(recording).digest("hex");
    const s = await withSounds([{ ...DOOR, id: "5", size: recording.length, hash }]);
    s.served.set(`${ADDRESS}/${hash}.ogg`, () => new Response(recording));
    const send = s.platform.streamFetch;
    s.platform.streamFetch = async (request) => {
      const reply = await send(request);
      return request.bytes ? reply : new Response(await reply.text(), { status: reply.status });
    };
    await s.engine.request("sounds.download", { sections: ["home"] });
    const kept = await s.engine.request("sounds.file", { id: "5" });
    expect(new Uint8Array((await kept?.arrayBuffer()) ?? new ArrayBuffer())).toEqual(recording);
  });

  it("come from the internet once", async () => {
    const s = await withSounds();
    const get = () => s.engine.request("sounds.file", { id: DOOR.id });
    await Promise.all([get(), get()]);
    expect(await (await get())?.text()).toBe("sound 3");
    expect(s.fetched).toEqual([DOOR.id]);
  });

  it("are downloaded for the sections that are on, and go on after a lost connection", async () => {
    const s = await withSounds();
    const about = () => s.engine.request("sounds.about", { sections: ["modern"] });
    const works = s.served.get(`${ADDRESS}/${PHONE.hash}.ogg`);
    s.served.set(`${ADDRESS}/${PHONE.hash}.ogg`, () => new Response("", { status: 503 }));
    await expect(s.engine.request("sounds.download", { sections: ["modern"] })).rejects.toThrow();
    expect(await about()).toMatchObject({ isWhole: false, isDownloading: false });
    if (works) s.served.set(`${ADDRESS}/${PHONE.hash}.ogg`, works);
    s.fetched.length = 0;
    await s.engine.request("sounds.download", { sections: ["modern"] });
    expect(s.fetched).not.toContain(DOOR.id);
    const size = RAIN.size + TRAFFIC.size + PHONE.size;
    expect(await about()).toMatchObject({ isWhole: true, size, kept: size });
    await s.engine.request("sounds.remove");
    expect(await about()).toMatchObject({ isWhole: false, kept: 0 });
    expect(await s.platform.files.list()).toEqual([]);
  });

  it("survive the clean-up at the start, which still removes everything else", async () => {
    const s = await withSounds();
    await s.engine.request("sounds.file", { id: DOOR.id });
    await s.platform.files.put(new Blob(["stray"]));
    const later = new Store(s.platform.db, { now: () => Date.now() + 2 * 24 * 60 * 60 * 1000 });
    const own = async () => new Set([DOOR.hash]);
    const broken = async () => Promise.reject(new Error("no list"));
    expect(await cleanUpFiles(later, s.platform.files, [], broken)).toBe(0);
    expect(await cleanUpFiles(later, s.platform.files, [], own)).toBe(1);
    expect((await s.platform.files.list()).map(({ hash }) => hash)).toEqual([DOOR.hash]);
  });
});
