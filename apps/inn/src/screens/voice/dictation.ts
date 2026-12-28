import { useSyncExternalStore } from "react";
import { ask } from "../../lib/engine";
import { createDictation, type Dictating } from "./dictationStore";
import { MicrophoneError, openMicrophone } from "./microphone";

export const dictation = createDictation({
  open: openMicrophone,
  isHidden: () => document.visibilityState === "hidden",
  write: (chatId, sound, seconds) => ask("dictation.write", { chatId, sound, seconds }),
});

export const useDictating = (): Dictating | null =>
  useSyncExternalStore(dictation.subscribe, dictation.state);

const WORDS: Record<MicrophoneError["why"], string> = {
  refused:
    "The microphone is blocked. Allow it for The Lazy Inn in the settings of your browser or device, then try again.",
  missing: "No microphone was found.",
  busy: "The microphone couldn't be opened. Another app may be using it.",
  unsupported: "This browser doesn't allow the microphone here.",
};
export const microphoneWords = (error: unknown): string | undefined =>
  error instanceof MicrophoneError ? WORDS[error.why] : undefined;
