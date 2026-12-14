import type { EngineError } from "@thelazyinn/core";
import { useSyncExternalStore } from "react";
import { ask, engine, type RequestResult, toError } from "../../lib/engine";

export type AddonInfo = RequestResult<"addons.list">[number];
type State = { list?: AddonInfo[]; error?: EngineError };

let state: State = {};
let started = false;
const listeners = new Set<() => void>();

export async function reloadAddons(): Promise<void> {
  try {
    state = { list: await ask("addons.list", undefined) };
  } catch (error) {
    state = { ...state, error: toError(error) };
  }
  for (const listener of listeners) listener();
}

function start(): void {
  if (started) return;
  started = true;
  void reloadAddons();
  engine.on("changed", ({ what }) => {
    if (what === "addons" || what === "settings") void reloadAddons();
  });
}

/** One list for the whole app, read again whenever addons change. */
export function useAddonList(): State & { reload: () => Promise<void> } {
  start();
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  return { ...current, reload: reloadAddons };
}

export const isRunning = (addon: AddonInfo): boolean =>
  addon.isEnabled && addon.status === "running";
