import { useSyncExternalStore } from "react";

export const TIPS = {
  pictures: {
    title: "See your story",
    text: "Choose a model under Painting, and you can paint moments of a story and portraits for your characters.",
  },
  voice: {
    title: "Hear your story",
    text: "One model reads messages to you, another writes down what you say. With both, you can talk with your characters out loud.",
  },
  messages: {
    title: "Every message can change",
    text: "Its More button lets you edit it, delete it or start a new story from there. Holding a message opens the same list.",
  },
  personas: {
    title: "This is you",
    text: "A persona tells characters who they are talking to. Make a few, and choose one for each story.",
  },
  presets: {
    title: "How the AI writes",
    text: "A preset sets the length, the tense and the mood of replies. The one that comes with the app is a good start.",
  },
  lorebooks: {
    title: "A world to remember",
    text: "Write down places, people and rules. The AI is told about them only when they come up.",
  },
  discover: {
    title: "More to add",
    text: "Characters, looks, presets and addons made for the app. Open one to see it before you add it.",
  },
  addons: {
    title: "Give stories more",
    text: "Addons can track moods, roll dice or draw their own panels. They can do only what you approve.",
  },
} as const;
export type TipId = keyof typeof TIPS;

const KEY = "inn.tips";
let waiting: readonly TipId[] | undefined;
const listeners = new Set<() => void>();
const NONE: readonly TipId[] = [];

/** The tips someone hasn't seen yet, from what was stored. */
export function readTips(stored: string | null): readonly TipId[] {
  const names = (stored ?? "").split(",");
  return (Object.keys(TIPS) as TipId[]).filter((id) => names.includes(id));
}

function now(): readonly TipId[] {
  if (waiting === undefined) {
    try {
      waiting = readTips(localStorage.getItem(KEY));
    } catch {
      waiting = NONE;
    }
  }
  return waiting;
}

function keep(next: readonly TipId[]): void {
  waiting = next;
  try {
    localStorage.setItem(KEY, next.join(","));
  } catch {
    // Without storage the tips only last until this page closes.
  }
  for (const listener of listeners) listener();
}

/** Only for someone new, or who asked for the tour: others know their way around. */
export const offerTips = (): void => keep(Object.keys(TIPS) as TipId[]);
export const closeTip = (id: TipId): void => keep(now().filter((other) => other !== id));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useIsWaiting = (id: TipId): boolean =>
  useSyncExternalStore(subscribe, now).includes(id);
