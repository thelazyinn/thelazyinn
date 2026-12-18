/** What the screens know about sync: its state, the open questions and the other devices. */
import type { Conflict, EngineRequests, SyncState } from "@thelazyinn/core";
import { useSyncExternalStore } from "react";
import { ask, engine } from "./engine";

/**
 * Sync is hidden from released apps until it has been tried on real devices. Setting
 * `inn.sync` to `on` in local storage shows it in a built app, which the end-to-end tests do.
 */
export const SHOW_SYNC = __SYNC__ || isSwitchedOn();

function isSwitchedOn(): boolean {
  try {
    return localStorage.getItem("inn.sync") === "on";
  } catch {
    return false;
  }
}

type Choice = Parameters<EngineRequests["sync.answer"]>[0]["choice"];
export type SyncDevice = Awaited<ReturnType<typeof devicesNow>>[number];
const devicesNow = () => ask("sync.devices");

export type SyncInfo = {
  status: SyncState;
  conflicts: Conflict[];
  devices: SyncDevice[];
};

const OFF: SyncInfo = {
  status: { state: "off", isWaiting: false, savedAt: null },
  conflicts: [],
  devices: [],
};

let info = OFF;
const listeners = new Set<() => void>();
let running: Promise<void> | undefined;
let isStale = false;

function set(next: SyncInfo): void {
  info = next;
  for (const listener of listeners) listener();
}

/** Reads everything again. Calls made meanwhile are answered by one more round. */
export function refreshSync(): Promise<void> {
  isStale = true;
  running ??= (async () => {
    while (isStale) {
      isStale = false;
      const status = await ask("sync.status");
      const isOn = status.state !== "off";
      set({
        status,
        devices: isOn ? await devicesNow() : [],
        conflicts: isOn && status.questions !== 0 ? await ask("sync.conflicts") : [],
      });
    }
  })()
    // The engine is closed for a moment while it restarts. The next event reads again.
    .catch(() => undefined)
    .finally(() => {
      running = undefined;
    });
  return running;
}

/** Follows sync while the app is open. Returns how to stop. */
export function watchSync(): () => void {
  const off = engine.on("sync", () => void refreshSync());
  // Leaving the app saves at once; coming back looks for news.
  const onVisibility = () => {
    void ask("sync.now")
      .catch(() => undefined)
      .then(refreshSync);
  };
  document.addEventListener("visibilitychange", onVisibility);
  void refreshSync();
  return () => {
    off();
    document.removeEventListener("visibilitychange", onVisibility);
    set(OFF);
  };
}

export function useSync(): SyncInfo {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => info,
  );
}

/** The questions this device is to answer. */
export const askable = (info: SyncInfo): Conflict[] => info.conflicts.filter((c) => c.canAnswer);

export async function answerConflict(conflict: Conflict, choice: Choice): Promise<void> {
  const { item, revision } = conflict;
  await ask("sync.answer", { item, choice, revision });
  await refreshSync();
}

export const isSyncOn = (): boolean => info.status.state !== "off";
