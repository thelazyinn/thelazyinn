import type { Store } from "../db/store.js";
import type { Ai } from "../engine/ai.js";
import type { Chats } from "../engine/chats.js";
import { decide, type Questions } from "../engine/decide.js";
import type { Events } from "../engine/events.js";
import { lastLines, loadStory, readChat } from "../engine/prompt.js";
import { type Settings, settingsIn, splitGeneration } from "../engine/settings.js";
import type { StorySetup } from "../engine/setup.js";
import type { Turns } from "../engine/turns.js";
import type { Cue } from "./cues.js";
import { isInSections, type PackSound, SOUND_SECTIONS, type SoundSection } from "./pack.js";
import type { SoundShelf } from "./shelf.js";

const READ = 6;
const DECIDE_WITHIN = 15_000;
/** Later than this, the moment for an effect has passed. */
const EFFECT_WITHIN = 6_000;
const NOTHING = "nothing";

const SECTIONS: Record<SoundSection, string> = {
  home: "Do scenes happen inside homes, with things like kitchens, doors, clocks and pets?",
  modern: "Is it set in modern times or the future, with things like cars, phones and machines?",
  old: "Is it set in old times or a fantasy world, with things like horses, swords and ships?",
  dark: "Is it dark, scary, violent or strange, with things like monsters, storms and weapons?",
};

/**
 * Up to three backgrounds are heard together. The weather has a list of its own: from one list
 * for all, a rainy street got the same rain three times.
 */
const LAYERS = {
  place: {
    question: "Which sound belongs to the place where they are right now?",
    none: "None of these belongs to this place",
  },
  weather: {
    question: "Which weather would they hear there right now?",
    none: "No weather can be heard",
  },
  near: {
    question:
      "Which thing close to them goes on making a sound right now, such as a fire or a machine?",
    none: "Nothing close by goes on making a sound",
  },
} as const;
/** What each question found. */
type Layers = Partial<Record<keyof typeof LAYERS, PackSound>>;
/** What is heard in a story, and the last message it was chosen from. */
export type SoundScene = { after: string | null; sounds: { id: string }[] };

const optionsOf = (sounds: readonly PackSound[], none: string) => ({
  ...Object.fromEntries(sounds.map(({ id, line }) => [id, line])),
  [NOTHING]: none,
});

export type HeardSound = { id: string; file: Blob };

/** Chooses what is heard in a story. The decision model picks, and nothing fitting is silence. */
export class Soundscape {
  private readonly scenes = new Map<string, { after: string | null; layers: Layers }>();
  /** Where each story was when its backgrounds were chosen. */
  private readonly chosenAt = new Map<string, string>();
  private readonly looking = new Set<string>();
  /** Stories where something happened while the last look was still running. */
  private readonly again = new Set<string>();
  private readonly sorting = new Map<string, Promise<readonly SoundSection[]>>();
  private readonly found = new Map<string, Promise<PackSound | null>>();

  constructor(
    private readonly parts: { store: Store; ai: Ai; turns: Turns },
    private readonly events: Events,
    private readonly chats: Chats,
    private readonly setup: StorySetup,
    readonly shelf: SoundShelf,
  ) {}

  isOn(settings: Settings): boolean {
    return this.shelf.isThere && settings.talkSoundscape && settings.decisionModel !== null;
  }

  /** The backgrounds that belong to where the story is now. */
  scene(chatId: string): SoundScene {
    const after = this.scenes.get(chatId)?.after ?? null;
    return { after, sounds: this.heard(chatId).map(({ id }) => ({ id })) };
  }

  private heard(chatId: string): PackSound[] {
    return [...new Set(Object.values(this.scenes.get(chatId)?.layers ?? {}))];
  }

  async file(id: string): Promise<Blob | null> {
    const sound = (await this.shelf.pack()).sounds.find((one) => one.id === id);
    return sound ? this.shelf.file(sound) : null;
  }

  /** Listens again to where the story is. Nobody waits for this. */
  async look(chatId: string): Promise<void> {
    if (this.looking.has(chatId)) {
      this.again.add(chatId);
      return;
    }
    this.looking.add(chatId);
    try {
      do {
        this.again.delete(chatId);
        await this.renew(chatId);
      } while (this.again.has(chatId));
    } catch (error) {
      console.warn("The background sounds stay as they are", error);
    } finally {
      this.looking.delete(chatId);
    }
  }

  private async renew(chatId: string): Promise<void> {
    const settings = await settingsIn(this.parts.store, chatId);
    if (!this.isOn(settings) || settings.backgroundLevel === "off") {
      this.set(chatId, null, {});
      this.chosenAt.delete(chatId);
      return;
    }
    if (settings.soundsKept === "all") {
      const { store } = this.parts;
      const usual = await settingsIn(store, null);
      void this.shelf
        .resume(usual.soundSections)
        .catch((error) => console.warn("Some sounds are still missing", error));
    }
    const story = await loadStory(this.parts.store, chatId);
    const last = story.messages.at(-1);
    if (!last) return;
    const sections = await this.sectionsOf(chatId, settings);
    const at = `${last.id}:${sections.join()}`;
    if (this.chosenAt.get(chatId) === at) return;
    const sounds = await this.offered(sections, "background");
    const now = this.heard(chatId);
    const answers = await this.ask(chatId, settings, {
      state: [
        ...lastLines(story, READ),
        `Heard in the background so far: ${now.map(({ line }) => line).join("; ") || "nothing yet"}`,
      ].join("\n\n"),
      questions: Object.fromEntries(
        Object.entries(LAYERS).map(([name, { question, none }]) => [
          name,
          {
            question: `${question} Keep what is heard already while it still fits.`,
            options: optionsOf(
              sounds.filter(({ isWeather = false }) => isWeather === (name === "weather")),
              none,
            ),
            none: NOTHING,
          },
        ]),
      ),
      signal: AbortSignal.timeout(DECIDE_WITHIN),
    });
    if (!answers) return;
    this.chosenAt.set(chatId, at);
    const before = this.scenes.get(chatId)?.layers ?? {};
    const layers: Layers = {};
    for (const name of Object.keys(LAYERS) as (keyof Layers)[]) {
      // What the model said nothing about goes on.
      const id = answers[name] ?? before[name]?.id;
      const sound = sounds.find((one) => one.id === id);
      if (sound) layers[name] = sound;
    }
    this.set(chatId, last.id, layers);
  }

  private set(chatId: string, after: string | null, layers: Layers) {
    const ids = ({ sounds }: SoundScene) => sounds.map(({ id }) => id).join();
    const before = this.scene(chatId);
    this.scenes.set(chatId, { after, layers });
    if (ids(this.scene(chatId)) !== ids(before)) this.events.changed("sounds", chatId);
    // The same sounds go on, so they still belong to the message that brought them.
    else if (after && before.after) this.scenes.set(chatId, { after: before.after, layers });
  }

  /** The recording for something the writer asked for, or null when none fits. */
  async effect(chatId: string, cue: Cue, sentence: string): Promise<HeardSound | null> {
    try {
      const sound = await this.pick(chatId, cue, sentence);
      return sound && { id: sound.id, file: await this.shelf.file(sound) };
    } catch (error) {
      console.warn("A sound stays silent", error);
      return null;
    }
  }

  private async pick(chatId: string, cue: Cue, sentence: string): Promise<PackSound | null> {
    const settings = await settingsIn(this.parts.store, chatId);
    if (!this.isOn(settings) || settings.effectLevel === "off") return null;
    const sections = await this.sectionsOf(chatId, settings);
    const sounds = await this.offered(sections, "effect");
    const what = cue.what.toLowerCase();
    const same = sounds.find(({ line }) => line.toLowerCase() === what);
    if (same) return same;
    const key = `${sections.join()}:${what}`;
    const known = this.found.get(key);
    if (known) return known;
    const work = this.choose(chatId, settings, sounds, cue.what, sentence);
    this.found.set(key, work);
    work.catch(() => this.found.delete(key));
    return work;
  }

  private async choose(
    chatId: string,
    settings: Settings,
    sounds: readonly PackSound[],
    what: string,
    sentence: string,
  ): Promise<PackSound | null> {
    const answers = await this.ask(chatId, settings, {
      state: `${sentence}\n\nThe sound to play: ${what}`,
      questions: {
        effect: {
          question: "Which recording sounds most like the sound to play?",
          options: optionsOf(sounds, "Every recording would sound wrong"),
          none: NOTHING,
        },
      },
      signal: AbortSignal.timeout(EFFECT_WITHIN),
    });
    if (!answers?.effect) throw new Error("Nothing was chosen");
    return sounds.find(({ id }) => id === answers.effect) ?? null;
  }

  private async offered(
    sections: readonly SoundSection[],
    kind: PackSound["kind"],
  ): Promise<PackSound[]> {
    const { sounds } = await this.shelf.pack();
    return sounds.filter((sound) => sound.kind === kind && isInSections(sound, sections));
  }

  /** What kinds of sounds a story can have. Found out once, and then the person's to change. */
  private async sectionsOf(chatId: string, settings: Settings): Promise<readonly SoundSection[]> {
    const { store } = this.parts;
    const usual = (await settingsIn(store, null)).soundSections;
    const { own } = splitGeneration((await readChat(store, chatId)).generationJson);
    if (own.soundSections) return own.soundSections.filter((one) => usual.includes(one));
    if (usual.length === 0) return usual;
    let work = this.sorting.get(chatId);
    if (!work) {
      work = this.sortOut(chatId, settings).finally(() => this.sorting.delete(chatId));
      this.sorting.set(chatId, work);
    }
    return (await work).filter((one) => usual.includes(one));
  }

  /** Looks at every kind, so one that is turned on later is known to fit or not. */
  private async sortOut(chatId: string, settings: Settings): Promise<readonly SoundSection[]> {
    const { store } = this.parts;
    const { text } = await this.setup.read(await loadStory(store, chatId));
    const answers = await this.ask(chatId, settings, {
      state: text,
      keep: "start",
      questions: Object.fromEntries(
        SOUND_SECTIONS.map((id) => [
          id,
          { question: SECTIONS[id], options: { yes: "Yes", no: "No" } },
        ]),
      ),
      signal: AbortSignal.timeout(DECIDE_WITHIN),
    });
    if (!answers) return SOUND_SECTIONS;
    const chosen = SOUND_SECTIONS.filter((id) => answers[id] !== "no");
    const { own } = splitGeneration((await readChat(store, chatId)).generationJson);
    // The person was quicker.
    if (own.soundSections) return own.soundSections;
    await this.chats.update({ id: chatId, own: { ...own, soundSections: chosen } });
    return chosen;
  }

  private async ask(
    chatId: string,
    settings: Settings,
    input: { state: string; keep?: "start" | "end"; questions: Questions; signal: AbortSignal },
  ): Promise<Record<string, string> | undefined> {
    const { answers, error } = await decide(this.parts, {
      keep: "end",
      ...input,
      purpose: "sounds",
      chatId,
      // Several hundred choices are too much for a model that writes its answer.
      settings: { ...settings, helperModel: null },
      fallback: null,
    });
    if (error) {
      console.warn("No sound was chosen", error);
      return undefined;
    }
    return Object.fromEntries(Object.entries(answers).map(([name, { choice }]) => [name, choice]));
  }
}
