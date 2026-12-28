import type { OpenWindowInfo } from "@thelazyinn/core";
import { useSyncExternalStore } from "react";

/**
 * Places in the story screen where addon windows go: docked beside the chat, in the strip above the message box,
 * and on the stage around the story's column of text.
 */
type Slot = "dock" | "strip" | "stage" | "column";

const slots: Record<Slot, HTMLElement | null> = {
  dock: null,
  strip: null,
  stage: null,
  column: null,
};
const listeners = new Set<() => void>();

const setter = (slot: Slot) => (element: HTMLElement | null) => {
  slots[slot] = element;
  for (const listener of listeners) listener();
};
export const dockSlot = setter("dock");
export const stripSlot = setter("strip");
export const stageSlot = setter("stage");
export const columnSlot = setter("column");

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useWindowSlot(slot: Slot): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slots[slot]);
}

let windows: readonly OpenWindowInfo[] = [];
/** The windows that stand beside the story, or in the strip where there is no room beside it. */
export function setStoryWindows(next: readonly OpenWindowInfo[]): void {
  if (next.length === windows.length && next.every((win, i) => win === windows[i])) return;
  windows = next;
  for (const listener of listeners) listener();
}
export function useStoryWindows(): readonly OpenWindowInfo[] {
  return useSyncExternalStore(subscribe, () => windows);
}

let seen = 0;
/** The newest window the user has had on the screen. Outlives the strip, which goes when a phone is turned. */
export const seenSerial = (): number => seen;
export function markSeen(windows: readonly OpenWindowInfo[]): void {
  seen = Math.max(seen, ...windows.map((win) => win.serial));
}
