import { useSyncExternalStore } from "react";

/**
 * Where the user is, kept in the address after `#`, so Back works everywhere, including Android.
 * `#/` stories, `#/story/<id>`, `#/library/<section>/<id>`, `#/discover`, `#/addons/<id>`, `#/settings/<section>`.
 */
export type Place = {
  tab: "stories" | "story" | "library" | "discover" | "addons" | "settings";
  rest: string[];
};

const TABS = ["stories", "story", "library", "discover", "addons", "settings"] as const;

export function parsePlace(hash: string): Place {
  const [first = "", ...rest] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  const tab = TABS.find((name) => name === first) ?? "stories";
  return { tab, rest: rest.filter(Boolean) };
}

const subscribe = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};

export function usePlace(): Place {
  return parsePlace(useSyncExternalStore(subscribe, () => window.location.hash));
}

export const href = (...path: string[]): string => `#/${path.map(encodeURIComponent).join("/")}`;

export function go(...path: string[]): void {
  window.location.hash = href(...path);
}

/** Goes somewhere without leaving the current place in the Back history. */
export function swap(...path: string[]): void {
  window.location.replace(href(...path));
}
