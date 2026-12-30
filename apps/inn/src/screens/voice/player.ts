import { useSyncExternalStore } from "react";
import { ask, toError } from "../../lib/engine";
import { openSpeaker } from "../../lib/speaker";
import { createPlayer, type Reading } from "./playerStore";

type Tell = (error: unknown, id: string) => void;
/** What began by itself, so it says nothing when there is nothing to read. */
let automatic = "";
const problems = new Set<Tell>();

export const player = createPlayer({
  open: openSpeaker,
  onError: (error, id) => {
    if (id === automatic && toError(error).code === "NOTHING_TO_READ") return;
    for (const tell of problems) tell(error, id);
  },
});

/** Told about each reading that failed, to show it. */
export function onReadingProblem(tell: Tell): () => void {
  problems.add(tell);
  return () => {
    problems.delete(tell);
  };
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") player.pause();
});

export function readAloud(
  messageId: string,
  { isSimple, isAutomatic }: { isSimple?: boolean; isAutomatic?: boolean } = {},
): void {
  automatic = isAutomatic ? messageId : "";
  void player.play(messageId, () => ask("speech.read", { messageId, isSimple }));
}

const SAMPLE = "voice:";
export const tryVoice = (voice: string, isTalk = false) =>
  void player.play(SAMPLE + voice, () => ask("speech.try", { isTalk, ...(voice && { voice }) }));
export const isTrying = (reading: Reading | null, voice: string) => reading?.id === SAMPLE + voice;

export const useReading = (): Reading | null =>
  useSyncExternalStore(player.subscribe, player.state);
