import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { isHandheld } from "./sizes";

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

export type Turn = "forward" | "back" | "fade" | "none";

const mainTab = ({ tab }: Place) => (tab === "story" ? "stories" : tab);

/** How far inside its tab a page is. Shelves, and the parts of a settings page, are not pages. */
function depthOf({ tab, rest }: Place): number {
  switch (tab) {
    case "stories":
      return 0;
    case "story":
      return 1;
    case "library":
    case "discover":
      return Math.max(0, rest.length - 1);
    case "settings":
      return rest.length > 2 ? 2 : Math.min(rest.length, 1);
    default:
      return rest.length;
  }
}

/** How one page gives way to the next. `before` is the page that `from` was opened from. */
export function turnOf(from: Place, to: Place, before?: Place): Turn {
  const step = depthOf(to) - depthOf(from);
  if (mainTab(from) !== mainTab(to)) {
    const isReturn = before && href(before.tab, ...before.rest) === href(to.tab, ...to.rest);
    if (depthOf(from) > 0 && isReturn) return "back";
    return depthOf(to) > 0 ? "forward" : "fade";
  }
  if (step !== 0) return step > 0 ? "forward" : "back";
  if (from.rest[0] === to.rest[0]) return "none";
  if (to.tab === "story") return "fade";
  return to.tab === "settings" ? "forward" : "none";
}

const listeners = new Set<() => void>();
const trail: string[] = [];
/** The address on screen. It follows the real one as soon as the old page has been kept as a picture. */
let shown = "";
let current: ViewTransition | undefined;
/** A browser that slides pages with the finger by itself has already shown this change. */
let isSlid = false;
const onPopState = (event: PopStateEvent) => {
  isSlid = event.hasUAVisualTransition === true;
};

function show(): void {
  shown = window.location.hash;
  for (const listener of listeners) listener();
}

function onHashChange(): void {
  const next = window.location.hash;
  const from = trail.at(-1) ?? "";
  if (next === from) {
    show();
    return;
  }
  const before = trail.at(-2);
  const turn = turnOf(
    parsePlace(from),
    parsePlace(next),
    before === undefined ? undefined : parsePlace(before),
  );
  if (next === before) trail.pop();
  else trail.push(next);
  if (trail.length > 50) trail.shift();
  if (turn === "none" || isSlid || !isHandheld() || !document.startViewTransition) {
    show();
    return;
  }

  const root = document.documentElement;
  // A sheet that closes as the page changes would slide along with it.
  const isCovered = document.querySelector(
    ':is([role="dialog"], [role="alertdialog"]):not([data-closed], [data-closed] *)',
  );
  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Side by side, only a part of the window changes.
  const isWide = window.matchMedia("(min-width: 768px)").matches;
  // A story has no tab bar, so there the bar goes along with its page.
  const isStory = [from, next].some((hash) => parsePlace(hash).tab === "story");
  root.toggleAttribute("data-bar-stays", !isStory);
  root.dataset.turn = isCovered || isStill || isWide ? "fade" : turn;
  const move = document.startViewTransition(() => flushSync(show));
  current = move;
  // Rejects when the next page change comes first, or while the app is out of sight.
  move.ready.catch(() => {});
  void move.finished.finally(() => {
    if (current === move) delete root.dataset.turn;
  });
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    shown = window.location.hash;
    trail.splice(0, trail.length, shown);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("hashchange", onHashChange);
  };
}

const address = () => (listeners.size === 0 ? window.location.hash : shown);

export function usePlace(): Place {
  return parsePlace(useSyncExternalStore(subscribe, address));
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
