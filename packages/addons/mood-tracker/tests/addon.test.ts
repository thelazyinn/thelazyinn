import type { DecideRequest, Story, View } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createFakeInn, createStory, type FakeInnOptions } from "../../test-inn.js";
import addon from "../src/index.js";
import { readMoods } from "../src/mood.js";

const pickWary = ({ questions }: DecideRequest) =>
  Object.fromEntries(
    Object.keys(questions).map((name) => [
      name,
      name.endsWith("word") ? "wary" : name.includes("stat") ? "high" : null,
    ]),
  );

async function start(options: FakeInnOptions = {}) {
  const fake = createFakeInn({ decide: pickWary, ...options });
  await addon.register(fake.inn);
  return fake;
}

const said = ["Hello", "Hm. Who sent you?"];
const spokenBy = (story: Story, index = 0): Story => ({
  ...story,
  speaker: story.participants[index] ?? null,
});
const flat = (view: View | null): View[] =>
  !view ? [] : [view, ...("children" in view ? view.children.flatMap(flat) : [])];
const textOf = (view: View | null) => JSON.stringify(view);

describe("after a reply", () => {
  it("reads only the one who spoke, in one request", async () => {
    const fake = await start();
    const story = spokenBy(createStory({ messages: said, people: ["Mira", "Ren"] }), 1);
    await fake.finishReply(story);
    expect(fake.decided).toHaveLength(1);
    const { people, latest } = readMoods(story.state.get());
    expect(Object.keys(people)).toEqual(["name:ren"]);
    expect(latest).toBe("name:ren");
    expect(people["name:ren"]?.stats.Trust).toBe(68);
  });

  it("keeps people by character, since a copied story gives them new ids", async () => {
    const fake = await start();
    const story = createStory({ messages: said });
    const [mira] = story.participants;
    if (!mira) throw new Error("no one is in the story");
    const person = { ...mira, characterId: "char-1" };
    await fake.finishReply({ ...story, participants: [person], speaker: person });
    expect(Object.keys(readMoods(story.state.get()).people)).toEqual(["char-1"]);
  });

  it("says why nothing changed when no model answers, instead of failing", async () => {
    const fake = await start({
      decide: () => {
        throw Object.assign(new Error("no model"), { code: "AI_UNAVAILABLE" });
      },
    });
    const story = spokenBy(createStory({ messages: said }));
    await fake.finishReply(story);
    expect(story.state.get()).toBeUndefined();
    expect(textOf(await fake.glance("mood").render(story))).toContain("no AI model answered");
  });

  it("doesn't hide a fault of its own", async () => {
    const fake = await start({
      decide: () => {
        throw new TypeError("broken");
      },
    });
    await expect(fake.finishReply(spokenBy(createStory({ messages: said })))).rejects.toThrow(
      "broken",
    );
  });
});

describe("a large group", () => {
  it("is read with several requests at the same time, but never all at once", async () => {
    let now = 0;
    let most = 0;
    const fake = await start({
      decide: async (request) => {
        now += 1;
        most = Math.max(most, now);
        await new Promise((resolve) => setImmediate(resolve));
        now -= 1;
        return pickWary(request);
      },
    });
    const people = Array.from({ length: 10 }, (_, i) => `Guest ${i}`);
    const story = createStory({ messages: said, people });
    await fake.panel("window").onAction?.({ action: "readAll", inputs: {} }, story);
    expect(fake.decided).toHaveLength(5);
    expect(most).toBe(3);
    expect(Object.keys(readMoods(story.state.get()).people)).toHaveLength(10);
  });
});

describe("on the screen", () => {
  it("shows nothing at a glance until a mood is known, and offers to read the story", async () => {
    const fake = await start();
    const story = createStory({ messages: said, people: ["Mira", "Ren", "Ida"] });
    expect(await fake.glance("mood").render(story)).toBeNull();
    const panel = fake.panel("window");
    expect(textOf(await panel.render(story, null))).toContain("Read the story so far");
    await panel.onAction?.({ action: "readAll", inputs: {} }, story);
    expect(fake.decided).toHaveLength(2);
    expect(Object.keys(readMoods(story.state.get()).people)).toHaveLength(3);
  });

  it("switches between people, and sends the drawing to frames that are open", async () => {
    const fake = await start();
    const story = createStory({ messages: said, people: ["Mira", "Ren"] });
    const glance = fake.glance("mood");
    await glance.onAction?.({ action: "readAll", inputs: {} }, story);
    await glance.onAction?.({ action: "show", value: "name:mira", inputs: {} }, story);
    const views = flat(await glance.render(story));
    expect(views.filter((view) => view.type === "badge").map((badge) => badge.text)).toEqual([
      "Mira wary",
      "Ren wary",
    ]);
    const drawing = views.find((view) => view.type === "frame");
    expect(drawing?.data).toMatchObject({ name: "Mira" });
    expect(fake.framePosts.at(-1)?.data).toEqual(drawing?.data);
  });

  it("saves a corner that was dragged", async () => {
    const story = spokenBy(createStory({ messages: said }));
    const fake = await start({ openStory: story });
    await fake.finishReply(story);
    fake.fromFrame("mood", { chatId: "chat-1", key: "name:mira", stat: "Trust", value: 20 });
    await expect.poll(() => readMoods(story.state.get()).people["name:mira"]?.stats.Trust).toBe(20);
  });
});

describe("what the writer is told", () => {
  it("gets the moods in words, unless the user only wants to watch", async () => {
    const fake = await start();
    const story = spokenBy(createStory({ messages: said }));
    expect(await fake.inject(story)).toEqual([]);
    await fake.finishReply(story);
    expect((await fake.inject(story))[0]?.content).toContain("Mira feels wary: trust high");
    expect(await fake.inject({ ...story, settings: { steer: false } })).toEqual([]);
  });
});

describe("reading the same message again", () => {
  const rises = ({ questions }: DecideRequest) =>
    Object.fromEntries(
      Object.entries(questions).map(([name, { options }]) => [
        name,
        name.endsWith("word") ? "happy" : "rose a lot" in options ? "rose a lot" : "high",
      ]),
    );
  const mira = (story: Story) => readMoods(story.state.get()).people["name:mira"];
  const old = {
    name: "Mira",
    stats: { Trust: 50 },
    changes: {},
    trail: [{ x: 0, y: 0, word: "shy" }],
  };

  it("counts a continued reply once", async () => {
    const fake = await start({ decide: rises });
    const story = spokenBy(
      createStory({ messages: said, state: { people: { "name:mira": old }, latest: null } }),
    );
    await fake.finishReply(story);
    expect(mira(story)?.stats.Trust).toBe(64);
    await fake.finishReply(story);
    expect(mira(story)?.stats.Trust).toBe(64);
    expect(mira(story)?.trail).toHaveLength(2);
  });

  it("gives the same values however often the story is read, and asks for them anew", async () => {
    const fake = await start({ decide: rises });
    const story = createStory({
      messages: said,
      state: { people: { "name:mira": old }, latest: null },
    });
    const readAll = () => fake.panel("window").onAction?.({ action: "readAll", inputs: {} }, story);
    await readAll();
    const first = mira(story);
    expect(first?.stats.Trust).toBe(68);
    await readAll();
    expect(mira(story)).toEqual(first);
  });

  it("keeps a corner that was dragged while the story was being read", async () => {
    const story = createStory({ messages: said, people: ["Mira", "Ren"] });
    const fake = await start({ openStory: story });
    const reading = fake.panel("window").onAction?.({ action: "readAll", inputs: {} }, story);
    fake.fromFrame("mood", { chatId: "chat-1", key: "name:mira", stat: "Trust", value: 20 });
    await reading;
    expect(mira(story)?.stats).toMatchObject({ Trust: 20, Respect: 68 });
    expect(Object.keys(readMoods(story.state.get()).people)).toHaveLength(2);
  });
});

describe("a character that changed in the library", () => {
  const people = {
    "char-1": { name: "Mira", stats: { Trust: 90 }, changes: {}, trail: [] },
  };

  it("keeps the mood when the character was deleted there", async () => {
    const fake = await start();
    const story = createStory({ messages: said, state: { people, latest: null } });
    expect((await fake.inject(story))[0]?.content).toContain("Mira: trust very high");
  });

  it("goes by the new name at once", async () => {
    const fake = await start();
    const story = createStory({
      messages: said,
      people: ["Mirabel"],
      state: { people, latest: null },
    });
    const participants = story.participants.map((one) => ({ ...one, characterId: "char-1" }));
    expect((await fake.inject({ ...story, participants }))[0]?.content).toContain(
      "- Mirabel: trust",
    );
  });
});
