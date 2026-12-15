import { useSyncExternalStore } from "react";

/** Places in the story screen where addon windows go: beside the chat, and above the message box. */
type Slot = "dock" | "bubbles";

const slots: Record<Slot, HTMLElement | null> = { dock: null, bubbles: null };
const listeners = new Set<() => void>();

const setter = (slot: Slot) => (element: HTMLElement | null) => {
  slots[slot] = element;
  for (const listener of listeners) listener();
};
export const dockSlot = setter("dock");
export const bubbleSlot = setter("bubbles");

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useWindowSlot(slot: Slot): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slots[slot]);
}
