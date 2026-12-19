import type { SyncState } from "@thelazyinn/core";

/** How a first sync from another device is going. */
export function fillWords(fill: NonNullable<SyncState["fill"]>): string {
  if (fill.isWaiting) {
    return "Waiting for your other device. Open The LazyInn there and allow this one.";
  }
  const reached = fill.total > 0 ? Math.floor((fill.done / fill.total) * 100) : 0;
  const what = fill.isFiles ? `${fill.done} of ${fill.total} pictures` : `${reached}%`;
  return `Keep The LazyInn open on your other device until this finishes. ${what}`;
}
