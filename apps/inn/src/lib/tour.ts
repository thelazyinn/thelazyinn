import { useSyncExternalStore } from "react";
import { type Place, parsePlace, swap } from "./nav";
import { offerTips } from "./tips";

export type TourState = {
  hasConnection: boolean;
  hasModel: boolean;
  hasHelper: boolean;
  hasDecider: boolean;
};

export type TourStep = {
  /** The address of the page it is about. */
  path: readonly [Place["tab"], ...string[]];
  /** What it points at: the first of these `data-tour` marks that is on the page. */
  marks: readonly string[];
  title: string;
  text: string;
  /** Said instead of `text` once `isDone`. */
  doneText?: string;
  isDone?: (state: TourState) => boolean;
};

export const TOUR: readonly TourStep[] = [
  {
    path: ["settings", "connections"],
    marks: ["connect"],
    title: "Connect an AI",
    text: "Characters need an AI to speak. Add a service you use and paste your key, or point the app at a model on your own computer.",
    doneText:
      "You're connected. You can add more services here, and use each for what it does best.",
    isDone: (state) => state.hasConnection,
  },
  {
    path: ["settings", "models", "stories"],
    marks: ["main-model"],
    title: "Who writes your stories",
    text: "The main model writes every reply. Choose the best one you're happy to pay for.",
    isDone: (state) => state.hasModel,
  },
  {
    path: ["settings", "models", "stories"],
    marks: ["helper-model"],
    title: "A helper for small jobs",
    text: "It names stories, tidies characters and remembers what happened. A cheap, fast model is enough. Without one, the main model does it.",
    isDone: (state) => state.hasHelper,
  },
  {
    path: ["settings", "models", "stories"],
    marks: ["decision-model"],
    title: "Quick decisions",
    text: "It picks who speaks next, which moments get a picture and which sounds you hear. OpenRouter and NanoGPT have models for this. Without one, the helper does it.",
    isDone: (state) => state.hasDecider,
  },
  {
    path: ["library", "characters"],
    marks: ["shelves"],
    title: "Your library",
    text: "The people in your stories live here, with your personas, presets and lorebooks beside them.",
  },
  {
    path: ["library", "characters"],
    marks: ["new-character"],
    title: "Bring your own",
    text: "Choose New to import a character card, as a PNG or JSON file, or to make someone from scratch. The other shelves have an Import button of their own.",
  },
  {
    path: ["stories"],
    marks: ["starters", "new-story"],
    title: "Start a story",
    text: "Your stories live here. Pick someone and write the first line.",
  },
];

/** The same address however it is written: the first part of a page can be left out. */
function fullPath({ tab, rest }: Place, isWide: boolean): string {
  if (tab === "library" && rest.length === 0) return "library/characters";
  // Wide windows show the first section beside the list.
  if (tab === "settings" && rest.length === 0 && isWide) return "settings/connections";
  if (tab === "settings" && rest.length === 1 && rest[0] === "models")
    return "settings/models/stories";
  return [tab, ...rest].join("/");
}

/** The first step after this one that is about another page. */
export function nextPage(step: number): number {
  const here = TOUR[step]?.path.join("/");
  const next = TOUR.findIndex((other, index) => index > step && other.path.join("/") !== here);
  return next < 0 ? TOUR.length : next;
}

export type Where = "here" | "next" | "elsewhere" | "in a story";

/** Where someone is, seen from a step. Doing what a step asks can open the page of the next one. */
export function whereIs(step: number, place: Place, isWide = false): Where {
  const path = fullPath(place, isWide);
  if (TOUR[step]?.path.join("/") === path) return "here";
  // Steps can share a page, so the next one is the next page's first.
  if (TOUR[nextPage(step)]?.path.join("/") === path) return "next";
  return place.tab === "story" ? "in a story" : "elsewhere";
}

const KEY = "inn.tour";

/** The step someone had reached, from what was stored. */
export function readStep(stored: string | null): number | null {
  const step = stored ? Number(stored) : Number.NaN;
  return Number.isInteger(step) && step >= 0 && step < TOUR.length ? step : null;
}

let current: number | null | undefined;
const listeners = new Set<() => void>();

function now(): number | null {
  if (current === undefined) {
    try {
      current = readStep(localStorage.getItem(KEY));
    } catch {
      current = null;
    }
  }
  return current;
}

function keep(step: number | null): void {
  current = step;
  try {
    if (step === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(step));
  } catch {
    // Without storage the tour only lasts until this page closes.
  }
  for (const listener of listeners) listener();
}

/** Opens the page of a step and points at what it is about. */
export function showStep(step: number): void {
  const target = TOUR[step];
  // First the page: the step looks at the address to see where someone is.
  if (target && whereIs(step, parsePlace(window.location.hash)) !== "here") swap(...target.path);
  keep(target ? step : null);
}

export function startTour(): void {
  offerTips();
  showStep(0);
}
export const endTour = (): void => keep(null);
/** Goes on to a step whose page is already open. */
export const reachStep = (step: number): void => keep(step);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The step the tour is at, or null while there is none. */
export const useTour = (): number | null => useSyncExternalStore(subscribe, now);
