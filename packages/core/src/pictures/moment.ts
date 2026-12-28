import type { Store } from "../db/store.js";
import type { Ai } from "../engine/ai.js";
import { decide } from "../engine/decide.js";
import { loadStory, sdkMessages } from "../engine/prompt.js";
import type { Settings } from "../engine/settings.js";
import type { Turns } from "../engine/turns.js";

export const PICTURE_RATES = ["rarely", "sometimes", "often"] as const;
export type PictureRate = (typeof PICTURE_RATES)[number];

const RATE: Record<PictureRate, { replies: number; when: string }> = {
  rarely: { replies: 12, when: "only a turning point or an unforgettable sight" },
  sometimes: { replies: 5, when: "a new place, a new face, or a striking moment" },
  often: { replies: 2, when: "anything that is nice to look at and differs from before" },
};
const READ = 4;

/** Whether the newest reply gets a picture of its own. No answer means no picture, which costs nothing. */
export async function deservesPicture(
  parts: { store: Store; ai: Ai; turns: Turns },
  input: { chatId: string; messageId: string; settings: Settings; signal: AbortSignal },
): Promise<boolean> {
  const { chatId, messageId, settings, signal } = input;
  const { replies, when } = RATE[settings.aiPictureRate];
  const story = await loadStory(parts.store, chatId, messageId);
  const drawn = new Set(
    (
      await parts.store.all<{ messageId: string }>(
        "SELECT messageId FROM pictures WHERE chatId = ? AND kind = 'moment' AND json_extract(requestJson, '$.isBackdrop') IS NULL",
        [chatId],
      )
    ).map((row) => row.messageId),
  );
  const last = story.messages.findLastIndex((message) => drawn.has(message.id));
  const since = story.messages.slice(last + 1).filter((message) => message.role === "assistant");
  if (since.length < replies) return false;
  const names = new Map(story.cast.map((member) => [member.id, member.name]));
  const state = sdkMessages(story)
    .slice(-READ)
    .map(
      (message) => `${names.get(message.senderParticipantId ?? "") ?? "Narrator"}: ${message.text}`,
    )
    .join("\n\n");
  const { answers } = await decide(parts, {
    purpose: "pictureChoice",
    settings,
    state,
    keep: "end",
    questions: {
      picture: {
        question: "Does the last message deserve an illustration?",
        options: { yes: `It shows ${when}`, no: "Anything else, such as plain talk" },
      },
    },
    fallback: settings.mainModel,
    chatId,
    signal,
  });
  return answers.picture?.choice === "yes";
}
