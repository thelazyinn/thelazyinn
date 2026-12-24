import type { Store } from "../db/store.js";
import type { Ai } from "../engine/ai.js";
import { decide } from "../engine/decide.js";
import { loadStory, type Story, sdkMessages } from "../engine/prompt.js";
import { type Settings, settingsIn, talkSettings } from "../engine/settings.js";
import type { Turns } from "../engine/turns.js";
import type { PictureStudio } from "./studio.js";
import type { PictureSize, SceneSheet } from "./types.js";

/** So a restless scene doesn't run up a bill: this often must the person speak in between. */
const LEAST_BETWEEN = 2;
const READ = 6;
const DECIDE_WITHIN = 20_000;

type Backdrop = { hash: string; messageId: string; sheet: SceneSheet | null };

/** Pictures of where a story is, to stand behind it. They are made quietly and never fail aloud. */
export class Backdrops {
  private readonly painting = new Set<string>();
  /** What the person had said when a picture was last tried. */
  private readonly tried = new Map<string, number>();
  /** The same, for when it was last asked whether the backdrop still fits. */
  private readonly asked = new Map<string, number>();
  private readonly sizes = new Map<string, PictureSize>();

  constructor(
    private readonly parts: { store: Store; ai: Ai; turns: Turns },
    private readonly studio: PictureStudio,
  ) {}

  /** The newest one on the story's open branch. */
  async latest(chatId: string): Promise<{ hash: string } | null> {
    const found = await this.find(await loadStory(this.parts.store, chatId));
    return found ? { hash: found.hash } : null;
  }

  private async find({ tree, messages }: Story): Promise<Backdrop | null> {
    const last = messages.at(-1);
    if (!last) return null;
    const path = tree.pathTo(last.id).map(({ id }) => id);
    const row = await this.parts.store.one<{
      hash: string;
      messageId: string;
      sheet: string | null;
    }>(
      `SELECT p.hash, p.messageId, json_extract(p.requestJson, '$.sheet') AS sheet
       FROM pictures p JOIN json_each(?) at ON at.value = p.messageId
       WHERE json_extract(p.requestJson, '$.isBackdrop') = 1
       ORDER BY at.key DESC, p.createdAt DESC, p.id DESC LIMIT 1`,
      [JSON.stringify(path)],
    );
    if (!row) return null;
    return { ...row, sheet: row.sheet ? (JSON.parse(row.sheet) as SceneSheet) : null };
  }

  /** Looks whether the story needs a new one, and makes it. Nobody waits for this. */
  async look(chatId: string, size?: PictureSize): Promise<void> {
    if (size) this.sizes.set(chatId, size);
    if (this.painting.has(chatId)) return;
    this.painting.add(chatId);
    try {
      await this.renew(chatId);
    } catch (error) {
      console.warn("The story got no new backdrop", error);
    } finally {
      this.painting.delete(chatId);
    }
  }

  private async renew(chatId: string): Promise<void> {
    const { store } = this.parts;
    const settings = talkSettings(await settingsIn(store, chatId));
    if (!settings.talkBackdrop || !settings.picturePainter) return;
    const story = await loadStory(store, chatId);
    const last = story.messages.at(-1);
    if (!last) return;
    const said = story.messages.filter(({ role }) => role === "user");
    const tried = this.tried.get(chatId);
    if (tried !== undefined && said.length >= tried && said.length - tried < LEAST_BETWEEN) return;
    const before = await this.find(story);
    if (before) {
      const at = story.messages.findIndex(({ id }) => id === before.messageId);
      const since = story.messages.slice(at + 1).filter(({ role }) => role === "user");
      if (since.length < LEAST_BETWEEN || this.asked.get(chatId) === said.length) return;
      this.asked.set(chatId, said.length);
      if (!(await this.looksDifferent(chatId, story, before, settings))) return;
    }
    this.tried.set(chatId, said.length);
    await this.studio.paintBackdrop({
      chatId,
      messageId: last.id,
      // A reply can still be cut short or taken back. What the person said stays.
      keptWith: (said.at(-1) ?? last).id,
      size: this.sizes.get(chatId) ?? "portrait",
      settings,
    });
  }

  private async looksDifferent(
    chatId: string,
    story: Story,
    { sheet }: Backdrop,
    settings: Settings,
  ): Promise<boolean> {
    const names = new Map(story.cast.map((member) => [member.id, member.name]));
    const latest = sdkMessages(story)
      .slice(-READ)
      .map(({ senderParticipantId, text }) => {
        const who = names.get(senderParticipantId ?? "") ?? "Narrator";
        return `${who}: ${text}`;
      });
    const { answers } = await decide(this.parts, {
      purpose: "pictureChoice",
      chatId,
      settings,
      state: [
        ...latest,
        `The backdrop shows: ${[sheet?.place, sheet?.light].filter(Boolean).join("; ") || "an earlier scene"}`,
      ].join("\n\n"),
      keep: "end",
      questions: {
        backdrop: {
          question: "Does the backdrop still fit where the story is now?",
          options: {
            fits: "Still the same surroundings, or people only talk",
            changed:
              "They are somewhere else now, the time of day or the weather changed, or something big changed how it looks around them",
          },
        },
      },
      fallback: settings.talkModel ?? settings.mainModel,
      signal: AbortSignal.timeout(DECIDE_WITHIN),
    });
    return answers.backdrop?.choice === "changed";
  }
}
