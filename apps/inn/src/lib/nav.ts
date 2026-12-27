import { useSyncExternalStore } from "react";

/**
 * Where the user is, kept in the address after `#`, so Back works everywhere, including Android.
 * `#/` stories, `#/story/<id>`, `#/story/<id>/voice`, `#/library/<section>/<id>`, `#/discover/<section>/<id>`, `#/addons/<id>`, `#/settings/<section>/<part>`.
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

/**
 * Handles Android's back gesture and the swipe from an iPhone's left edge: closes the menu, dialog or drawer on top first, then steps back
 * through hash history or up one level, returning `false` only at the root Stories tab.
 */
export function handleNativeBack(): boolean {
  // What opened last stands last in the page. One that is still fading out is already closed.
  const onTop = [
    ...document.querySelectorAll<HTMLElement>(
      ["dialog", "alertdialog", "menu", "listbox"]
        .map((role) => `[role="${role}"]:not([data-closed], [data-closed] *)`)
        .join(),
    ),
  ].at(-1);
  if (onTop) {
    const focused = document.activeElement;
    const isInside =
      focused instanceof HTMLElement &&
      (onTop.contains(focused) || focused.getAttribute("aria-controls") === onTop.id);
    const target = isInside ? focused : onTop;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  }

  const place = parsePlace(window.location.hash);
  if (place.tab === "stories" && place.rest.length === 0) {
    return false;
  }

  if (place.tab === "story") {
    swap("stories");
    return true;
  }
  // The parts of a settings page are tabs, not pages of their own. What a part opens is a page.
  if (place.tab === "settings" && (place.rest.length === 1 || place.rest.length === 2)) {
    swap("settings");
    return true;
  }
  if (place.rest.length > 1) {
    swap(place.tab, ...place.rest.slice(0, -1));
    return true;
  }
  if (place.rest.length === 1 && place.tab === "addons") {
    swap("addons");
    return true;
  }
  swap("stories");
  return true;
}

declare global {
  interface Window {
    __innHandleBack?: () => boolean;
  }
}

export function installNativeBackHandler(): () => void {
  window.__innHandleBack = handleNativeBack;
  return () => {
    if (window.__innHandleBack === handleNativeBack) delete window.__innHandleBack;
  };
}
