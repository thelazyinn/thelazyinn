import {
  type Action,
  defineAddon,
  type Inn,
  type JsonObject,
  type JsonValue,
  type Person,
  type Story,
  type View,
} from "@thelazyinn/sdk";
import {
  DEFAULT_STATS,
  describe,
  drawingOf,
  type Mood,
  type Moods,
  moodOf,
  questionsAbout,
  readMoods,
  setStat,
  startOf,
  statNames,
  transcript,
  withAnswers,
} from "./mood.js";

const FRAME = "mood";
const HEIGHT = 272;
/** Two people take 18 of the 20 questions one request may have. */
const AT_ONCE = 2;
/** Requests at the same time, so a large group is read before the app stops waiting for it. */
const SIDE_BY_SIDE = 3;
const AFTER_REPLY = { messages: 8, letters: 12_000 };
const WHOLE_STORY = { messages: 60, letters: 60_000 };

const codeOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
const PROBLEMS: Record<string, string> = {
  AI_UNAVAILABLE:
    "Not updated: no AI model answered. Check the decision or helper model in Settings.",
  LIMIT:
    "Not updated: this addon has used up its AI requests. You can raise the limit on its page.",
};

type Correction = { key: string; stat: string; value: number };

const stateOf = (moods: Moods): JsonObject => ({ people: moods.people, latest: moods.latest });
const characters = (story: Story): Person[] =>
  story.participants.filter((person) => person.kind === "ai");

export default defineAddon({
  register(inn: Inn) {
    /** By story. Only for the screen, so none of it is saved. */
    const problems = new Map<string, string>();
    const chosen = new Map<string, string>();
    /** Made by hand while a story is being read. The reading saves them, or it would lose to them. */
    const corrections = new Map<string, Correction[]>();

    inn.settings.define([
      {
        kind: "toggle",
        name: "steer",
        label: "Let moods shape the replies",
        help: "The AI gets a short note about how the characters feel. Turn it off to only watch.",
        value: true,
        perStory: true,
      },
      {
        kind: "text",
        name: "stats",
        label: "The six stats",
        help: "Six names with commas between them, such as Loyalty, Courage or Hunger.",
        value: DEFAULT_STATS.join(", "),
        perStory: true,
      },
    ]);

    const read = async (
      story: Story,
      people: readonly Person[],
      most: { messages: number; letters: number },
      isAfresh = false,
    ): Promise<void> => {
      const stats = statNames(story.settings.stats);
      const text = transcript(story.messages, story.participants, most);
      const message = story.messages.at(-1)?.id;
      if (!text || !message || people.length === 0) return;
      let moods = readMoods(story.state.get());
      const groups: Person[][] = [];
      for (let from = 0; from < people.length; from += AT_ONCE) {
        groups.push(people.slice(from, from + AT_ONCE));
      }
      const readGroup = async (group: readonly Person[]) => {
        const all = group.map((person, i) => {
          const { key, mood } = moodOf(moods, person);
          return {
            person,
            key,
            mood,
            at: `p${i}.`,
            start: startOf(mood, stats, message, isAfresh),
          };
        });
        const answers = await inn.ai.decide({
          state: text,
          questions: Object.assign(
            {},
            ...all.map(({ person, start, at }) => questionsAbout(person.name, stats, start, at)),
          ),
        });
        for (const { person, key, mood, start, at } of all) {
          const next = withAnswers(person.name, stats, start, answers, {
            at,
            message,
            ...(mood && { saved: mood }),
          });
          if (next) moods = { people: { ...moods.people, [key]: next }, latest: key };
        }
      };
      const mine: Correction[] = [];
      corrections.set(story.chatId, mine);
      try {
        for (let from = 0; from < groups.length; from += SIDE_BY_SIDE) {
          const done = await Promise.allSettled(
            groups.slice(from, from + SIDE_BY_SIDE).map(readGroup),
          );
          const failed = done.find((one) => one.status === "rejected");
          if (failed) throw failed.reason;
        }
        problems.delete(story.chatId);
      } catch (error) {
        const text = PROBLEMS[codeOf(error)];
        if (!text) throw error;
        problems.set(story.chatId, text);
      } finally {
        corrections.delete(story.chatId);
      }
      for (const { key, stat, value } of mine) moods = setStat(moods, key, stat, value);
      if (Object.keys(moods.people).length > 0) story.state.set(stateOf(moods));
      inn.draw.refresh();
    };

    inn.change.afterReply(async (story) => {
      // The one who spoke has changed most, and asking about one person keeps it quick and cheap.
      const speaker = characters(story).filter((person) => person.id === story.speaker?.id);
      if (speaker[0]) {
        chosen.set(story.chatId, moodOf(readMoods(story.state.get()), speaker[0]).key);
      }
      await read(story, speaker, AFTER_REPLY);
    });

    /** Those in the story now, in its order and by the names they have now. */
    const known = (story: Story): { key: string; mood: Mood }[] => {
      const moods = readMoods(story.state.get());
      const seen = new Set<string>();
      return characters(story).flatMap((person) => {
        const { key, mood } = moodOf(moods, person);
        if (!mood || seen.has(key)) return [];
        seen.add(key);
        return [{ key, mood: { ...mood, name: person.name } }];
      });
    };

    inn.prompt.inject((story) => {
      if (story.settings.steer === false) return [];
      const stats = statNames(story.settings.stats);
      const lines = known(story).map(({ mood }) => `- ${describe(mood, stats)}`);
      if (lines.length === 0) return [];
      return [
        {
          id: "moods",
          anchor: { zone: "postHistory" },
          role: "system",
          content: `How the characters feel right now. Let it color what they say and do, and never mention this note:\n${lines.join("\n")}`,
          maxTokens: 500,
        },
      ];
    });

    const draw = (story: Story): View => {
      const people = known(story);
      const problem = problems.get(story.chatId);
      const note: View[] = problem ? [{ type: "text", text: problem, style: "small" }] : [];
      const readAll: View = {
        type: "button",
        label: people.length > 0 ? "Read the story again" : "Read the story so far",
        look: people.length > 0 ? "quiet" : "primary",
        onPress: { action: "readAll" },
      };
      if (people.length === 0) {
        return {
          type: "column",
          children: [
            {
              type: "text",
              text: "Nobody's mood is known yet. It appears after the next reply.",
              style: "muted",
            },
            ...note,
            ...(story.messages.length > 0 ? [readAll] : []),
          ],
        };
      }
      const wanted = chosen.get(story.chatId) ?? readMoods(story.state.get()).latest;
      const shown = people.find((one) => one.key === wanted) ?? people[0];
      if (!shown) return { type: "column", children: note };
      const picture = drawingOf(
        story.chatId,
        shown.key,
        shown.mood,
        statNames(story.settings.stats),
      );
      // An open frame isn't told when its data changes.
      inn.frames.post(FRAME, picture);
      return {
        type: "column",
        gap: "small",
        children: [
          {
            type: "row",
            gap: "small",
            children: people.map(({ key, mood }): View => {
              const word = mood.trail.at(-1)?.word ?? "";
              const alone = word ? word[0]?.toUpperCase() + word.slice(1) : mood.name;
              return {
                type: "badge",
                text: people.length > 1 ? `${mood.name} ${word}`.trim() : alone,
                ...(people.length > 1 && {
                  tone: key === shown.key ? ("good" as const) : ("accent" as const),
                  onPress: { action: "show", value: key },
                }),
              };
            }),
          },
          { type: "frame", frame: FRAME, data: picture, height: HEIGHT },
          ...note,
          readAll,
        ],
      };
    };

    const press = async (action: Action, story: Story): Promise<void> => {
      if (action.action === "show" && typeof action.value === "string") {
        chosen.set(story.chatId, action.value);
        inn.draw.refresh();
      } else if (action.action === "readAll") {
        await read(story, characters(story), WHOLE_STORY, true);
      }
    };

    inn.ui.glance({
      id: "mood",
      title: "Mood",
      icon: "lucide:hexagon",
      render: (story) =>
        known(story).length > 0 || problems.has(story.chatId) ? draw(story) : null,
      onAction: press,
    });
    inn.ui.panel({
      id: "window",
      title: "Mood",
      icon: "lucide:hexagon",
      render: (story) =>
        story
          ? draw(story)
          : { type: "text", text: "Open a story to see how its characters feel.", style: "muted" },
      onAction: async (action, story) => {
        if (story) await press(action, story);
      },
    });
    inn.ui.button({
      id: "mood",
      place: "tray",
      label: "Mood",
      icon: "lucide:hexagon",
      onPress: () => {
        void inn.ui.open("window", null, {
          as: "floating",
          width: 340,
          height: 410,
          remember: true,
        });
      },
    });

    inn.frames.onMessage(FRAME, (data: JsonValue) => {
      if (typeof data !== "object" || data === null || Array.isArray(data)) return;
      const { chatId, key, stat, value } = data as JsonObject;
      if (typeof key !== "string" || typeof stat !== "string" || typeof value !== "number") return;
      const waiting = typeof chatId === "string" ? corrections.get(chatId) : undefined;
      if (waiting) {
        waiting.push({ key, stat, value });
        return;
      }
      void inn.story
        .run((story) => {
          if (story.chatId !== chatId) return;
          story.state.set(stateOf(setStat(readMoods(story.state.get()), key, stat, value)));
        })
        .catch((error: unknown) => {
          inn.ui.toast(
            codeOf(error) === "BUSY"
              ? "Wait until the reply is finished, then change it."
              : "That change couldn't be saved.",
          );
        })
        .finally(() => inn.draw.refresh());
    });
  },
});
