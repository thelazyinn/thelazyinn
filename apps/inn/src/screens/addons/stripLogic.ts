import type { OpenWindowInfo } from "@thelazyinn/core";
import type { Tone, View } from "@thelazyinn/sdk";

export type Chip = { text: string; value?: string; share?: number; tone?: Tone };

const MOST_CHIPS = 4;

/**
 * The values of a view that fit on one line, in the order it shows them: badges, meters and facts.
 * Folded parts and other tabs stay out, since the addon put them out of sight itself.
 */
export function chipsOf(view: View, chips: Chip[] = []): Chip[] {
  if (chips.length >= MOST_CHIPS) return chips;
  switch (view.type) {
    case "badge":
      chips.push({ text: view.text, ...(view.tone && { tone: view.tone }) });
      break;
    case "meter":
      chips.push({
        text: view.label,
        value: String(view.value),
        share: view.max > 0 ? Math.min(1, Math.max(0, view.value / view.max)) : 0,
        ...(view.tone && { tone: view.tone }),
      });
      break;
    case "facts":
      for (const { label, value } of view.items) chips.push({ text: label, value });
      break;
    case "row":
    case "column":
    case "grid":
    case "card":
      for (const child of view.children) chipsOf(child, chips);
      break;
    case "tabs":
      for (const child of view.tabs[0]?.children ?? []) chipsOf(child, chips);
      break;
  }
  return chips.slice(0, MOST_CHIPS);
}

export type StripPage<G> = { key: string; addonId: string; window?: OpenWindowInfo; glance?: G };

/**
 * What the strip holds, in the order of the addons. An addon's open window and its glance are about
 * the same thing, so they share a page: the glance is its line and the window what unfolds.
 */
export function pagesOf<G extends { key: string; addonId: string }>(
  windows: readonly OpenWindowInfo[],
  glances: readonly G[],
): StripPage<G>[] {
  const pages: StripPage<G>[] = [];
  const add = (addonId: string) => {
    const left = glances.filter((one) => one.addonId === addonId);
    for (const win of windows.filter((one) => one.addonId === addonId)) {
      const glance = left.shift();
      pages.push({ key: win.key, addonId, window: win, ...(glance && { glance }) });
    }
    for (const glance of left) pages.push({ key: `glance:${glance.key}`, addonId, glance });
  };
  for (const id of new Set([...glances, ...windows].map((one) => one.addonId))) add(id);
  return pages;
}

export type Wanted = { key: string; addonId: string };

/** A page changes its key when its window opens or closes. The addon it belongs to stays. */
export function pageAt(
  pages: readonly { key: string; addonId: string }[],
  wanted: Wanted | undefined,
): number {
  const same = pages.findIndex((page) => page.key === wanted?.key);
  if (same >= 0) return same;
  return Math.max(
    0,
    pages.findIndex((page) => page.addonId === wanted?.addonId),
  );
}

/** Windows that came back with the story wait folded. One just opened wants to be seen. */
export const wantsAttention = (win: OpenWindowInfo): boolean => !(win.remember && win.isAutoOpened);

/** The window to show now: the latest that was opened since the strip last looked. */
export const newlyOpened = (
  open: readonly OpenWindowInfo[],
  seen: number,
): OpenWindowInfo | undefined =>
  open
    .filter((win) => win.serial > seen && wantsAttention(win))
    .toSorted((a, b) => b.serial - a.serial)[0];
