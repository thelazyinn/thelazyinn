import type { PresetControl, PresetControlValues } from "@thelazyinn/sdk";
import { type Store, searchTextOf } from "../db/store.js";
import { HEARTHSIDE_DEFAULT_PRESET } from "../presets/defaults.js";
import type { Ai } from "./ai.js";
import { decide, type Questions } from "./decide.js";
import type { Events } from "./events.js";
import { characterFor, loadStory, presetFor, type Story } from "./prompt.js";
import { readSettings } from "./settings.js";
import type { Turns } from "./turns.js";

export type SetupChoice = { id: string; label: string; value: string | boolean; text: string };
export type SetupState =
  | { status: "running" }
  | { status: "done"; choices: SetupChoice[] }
  | { status: "failed" };

/** The first reply waits for this, so it can't be long. */
const TIME = 15_000;
const CARD_LENGTH = 8_000;
const NSFW = "nsfw";
const ADULTS = "everyoneIsAdult";

/** What a card can tell. Matters of taste, such as reply length, stay with the person. */
const ASKED: Record<string, { question: string; not?: readonly string[] }> = {
  pov: { question: "From which perspective is the opening message written?" },
  tense: { question: "In which tense is the opening message narrated?" },
  youAre: { question: "What does the opening message call the user in narration?" },
  actionStyle: { question: "How does the opening message write actions?" },
  genre: { question: "What kind of story do the cards and the opening set up?" },
  mood: { question: "What feeling runs underneath the cards and the opening?" },
  pace: { question: "Which pace suits this story?" },
  world: { question: "Does this story need a world that moves by itself?" },
  dialogue: { question: "How do these characters talk?" },
  initiative: { question: "How much do these characters do of their own accord?" },
  relationships: { question: "How fast would these characters grow close to the user?" },
  challenge: { question: "How hard should things be for the user in this story?" },
  realism: { question: "How close to real life is this story?" },
  // Never turned up for someone.
  violence: { question: "Do the cards ask for less violence than usual?", not: ["vivid"] },
};
const NEEDS_OPENING = new Set(["pov", "tense", "youAre", "actionStyle"]);

const KEEP_FIRST = "Choose the first option whenever the text gives no clear reason for another.";

/** Sets the default preset from the card, once, when a story starts. */
export class StorySetup {
  private readonly states = new Map<string, SetupState>();
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly ai: Ai,
    private readonly turns: Turns,
    private readonly events: Events,
  ) {}

  stateOf(chatId: string): SetupState | null {
    return this.states.get(chatId) ?? null;
  }

  /** Resolves when the story's settings no longer change by themselves. */
  async settled(chatId: string): Promise<void> {
    await this.running.get(chatId);
  }

  async begin(chatId: string): Promise<void> {
    const settings = await readSettings(this.store);
    const model = settings.decisionModel ?? settings.helperModel ?? settings.mainModel;
    if (!settings.setUpStories || !model) return;
    const story = await loadStory(this.store, chatId);
    const { id } = await presetFor(this.store, story.chat, settings);
    if (id !== HEARTHSIDE_DEFAULT_PRESET.id) return;
    this.states.set(chatId, { status: "running" });
    const work = this.choose(story)
      .then(
        (choices): SetupState => ({ status: "done", choices }),
        (): SetupState => ({ status: "failed" }),
      )
      .then((state) => {
        this.running.delete(chatId);
        if (state.status === "done" && state.choices.length === 0) this.states.delete(chatId);
        else this.states.set(chatId, state);
        this.events.changed("chats", chatId);
      });
    this.running.set(chatId, work);
  }

  dismiss(chatId: string): void {
    this.states.delete(chatId);
    this.events.changed("chats", chatId);
  }

  /** Puts back what was chosen here. What the person changed since then stays. */
  async undo(chatId: string): Promise<void> {
    const state = this.states.get(chatId);
    if (state?.status === "done") {
      const row = await this.store.one<{ presetValuesJson: string }>(
        "SELECT presetValuesJson FROM chats WHERE id = ?",
        [chatId],
      );
      const values = JSON.parse(row?.presetValuesJson ?? "{}") as Record<string, unknown>;
      for (const choice of state.choices) {
        if (values[choice.id] === choice.value) delete values[choice.id];
      }
      await this.store.batch([
        {
          sql: "UPDATE chats SET presetValuesJson = ?, updatedAt = ? WHERE id = ?",
          params: [JSON.stringify(values), this.store.now(), chatId],
        },
      ]);
    }
    this.dismiss(chatId);
  }

  private async choose(story: Story): Promise<SetupChoice[]> {
    const { store } = this;
    const chatId = story.chat.id;
    const settings = await readSettings(store);
    const { preset, values: set } = await presetFor(store, story.chat, settings);
    const { text, hasOpening } = await this.read(story);
    const controls = new Map(
      preset.sections.flatMap((section) => section.controls.map((one) => [one.id, one] as const)),
    );
    const isMatureAllowed =
      settings.showMatureContent &&
      (await this.turns.ages.under18In(chatId, story.cast, settings, { isAsking: false }))
        .length === 0;
    const questions = questionsFor(controls, set, hasOpening, isMatureAllowed);
    if (Object.keys(questions).length === 0) return [];
    const { answers, error } = await decide(
      { store, ai: this.ai, turns: this.turns },
      {
        purpose: "setup",
        chatId,
        settings,
        fallback: settings.mainModel,
        state: text,
        keep: "start",
        questions,
        signal: AbortSignal.timeout(TIME),
      },
    );
    if (error) throw error;
    const isSure = (name: string, least: number) => (answers[name]?.confidence ?? 1) >= least;
    const choices = Object.entries(answers).flatMap(([id, { choice }]): SetupChoice[] => {
      const control = controls.get(id);
      if (!control) return [];
      if (control.type === "toggle") {
        const isOn =
          choice === "yes" &&
          isSure(id, 0.8) &&
          answers[ADULTS]?.choice === "yes" &&
          isSure(ADULTS, 0.8);
        return isOn ? [{ id, label: control.label, value: true, text: "On" }] : [];
      }
      if (!("options" in control) || choice === control.defaultValue || !isSure(id, 0.5)) return [];
      const option = control.options.find((one) => one.value === choice);
      return option ? [{ id, label: control.label, value: choice, text: option.label }] : [];
    });
    if (choices.length > 0) {
      const chosen = Object.fromEntries(choices.map(({ id, value }) => [id, value]));
      await store.batch([
        {
          // What the person set in the meantime lies on top, and another preset gets nothing.
          sql: `UPDATE chats SET presetValuesJson = json_patch(?, presetValuesJson), updatedAt = ?
                WHERE id = ? AND presetId IS ?`,
          params: [JSON.stringify(chosen), store.now(), chatId, story.chat.presetId],
        },
      ]);
    }
    return choices;
  }

  private async read(story: Story): Promise<{ text: string; hasOpening: boolean }> {
    const { store } = this;
    const parts: string[] = [];
    for (const member of story.cast.filter((one) => one.leftAt === null)) {
      if (member.kind === "ai") {
        const card = await characterFor(store, member);
        const row = await store.one<{ tags: string | null; looks: string | null }>(
          "SELECT json_extract(cardJson, '$.data.tags') AS tags, json_extract(cardJson, '$.data.extensions.lazyinn.looks') AS looks FROM characters WHERE id = ?",
          [member.characterId ?? ""],
        );
        parts.push(
          [
            `Character: ${member.name}`,
            row?.tags && row.tags !== "[]" && `Tags: ${row.tags}`,
            card.description,
            row?.looks && `Looks: ${row.looks}`,
            card.personality,
            card.scenario && `Scenario: ${card.scenario}`,
          ]
            .filter(Boolean)
            .join("\n")
            .slice(0, CARD_LENGTH),
        );
      } else if (member.id === story.chat.activeParticipantId) {
        const persona = await store.one<{ description: string; looks: string }>(
          "SELECT description, looks FROM personas WHERE id = ?",
          [member.personaId ?? ""],
        );
        const about = [persona?.description, persona?.looks && `Looks: ${persona.looks}`];
        parts.push(
          [`The user plays: ${member.name}`, ...about].filter(Boolean).join("\n").slice(0, 2_000),
        );
      }
    }
    const opening = story.messages.map((message) => searchTextOf(message.parts)).join("\n\n");
    // The opening comes first, so that a small model never loses it.
    if (opening) parts.unshift(`Opening message:\n${opening.slice(0, 4_000)}`);
    return { text: parts.join("\n\n"), hasOpening: opening !== "" };
  }
}

function questionsFor(
  controls: ReadonlyMap<string, PresetControl>,
  set: PresetControlValues,
  hasOpening: boolean,
  isMatureAllowed: boolean,
): Questions {
  const questions: Record<string, Questions[string]> = {};
  for (const [id, { question, not }] of Object.entries(ASKED)) {
    const control = controls.get(id);
    if (!control || !("options" in control) || set[id] !== undefined) continue;
    if (!hasOpening && NEEDS_OPENING.has(id)) continue;
    const first = control.options.filter((one) => one.value === control.defaultValue);
    const others = control.options.filter(
      (one) => one.value !== control.defaultValue && !not?.includes(one.value),
    );
    questions[id] = {
      question: `${question} ${KEEP_FIRST}`,
      options: Object.fromEntries(
        [...first, ...others].map((one) => [
          one.value,
          one.description ? `${one.label}. ${one.description}` : one.label,
        ]),
      ),
    };
  }
  if (isMatureAllowed && controls.has(NSFW) && set[NSFW] === undefined) {
    questions[NSFW] = {
      question: "Is this card written for a story with sexual scenes between adults?",
      options: {
        no: "No, or it doesn't say.",
        yes: "Yes, its text or tags clearly say so.",
      },
    };
    questions[ADULTS] = {
      question: "Is every character, and the person the user plays, clearly 18 or older?",
      options: {
        unclear: "Someone's age isn't clear, or someone might be under 18.",
        yes: "Yes, the text leaves no doubt for anyone.",
      },
    };
  }
  return questions;
}
