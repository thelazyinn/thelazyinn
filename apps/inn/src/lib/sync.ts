/** What the screens know about sync: its state, the open questions and the other devices. */
import type { Conflict, EngineRequests, SyncState } from "@thelazyinn/core";
import { useSyncExternalStore } from "react";
import { deviceKind } from "./device";
import { ask, engine } from "./engine";
import { makeReport, takeTurn } from "./syncReport";

/**
 * Sync is shown in every build. A build made with `LAZYINN_SYNC=0` hides it, and setting
 * `inn.sync` to `on` in local storage shows it there.
 */
export const SHOW_SYNC = __SYNC__ || isSwitchedOn();

function isSwitchedOn(): boolean {
  try {
    return localStorage.getItem("inn.sync") === "on";
  } catch {
    return false;
  }
}

const COUNT_URL = __COUNT__;
/** False in a build that has nowhere to send the daily report. */
export const CAN_REPORT = COUNT_URL !== "";

async function report(): Promise<void> {
  if (!CAN_REPORT || !takeTurn(Date.now())) return;
  const facts = await ask("sync.facts");
  if (!facts) return;
  await fetch(`${COUNT_URL}/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(makeReport(facts, __APP_VERSION__, deviceKind())),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
}

type Choice = Parameters<EngineRequests["sync.answer"]>[0]["choice"];
export type SyncDevice = Awaited<ReturnType<typeof devicesNow>>[number];
const devicesNow = () => ask("sync.devices");

export type SyncInfo = {
  /** False until sync has been read once, so a screen doesn't show "off" while it is still starting. */
  isLoaded: boolean;
  /** What is shown before that comes from the last time, so the screen isn't empty. */
  isRemembered: boolean;
  status: SyncState;
  conflicts: Conflict[];
  devices: SyncDevice[];
};

const OFF: SyncInfo = {
  isLoaded: false,
  isRemembered: false,
  status: { state: "off", isWaiting: false, savedAt: null },
  conflicts: [],
  devices: [],
};

const REMEMBERED = "inn.syncSummary";
const FOLLOW_EVERY = 250;

type Summary = { savedAt: number | null; devices: SyncDevice[] };

/** Only what a screen needs to look right at once, for a device that syncs. */
function remember(next: SyncInfo): void {
  try {
    if (next.status.state === "off") localStorage.removeItem(REMEMBERED);
    else {
      const summary: Summary = {
        savedAt: next.status.savedAt,
        devices: next.devices.filter((d) => !d.isRemoved),
      };
      localStorage.setItem(REMEMBERED, JSON.stringify(summary));
    }
  } catch {
    // A full or blocked store only loses the head start.
  }
}

/** What the last run saw, until the engine has answered. */
function remembered(): SyncInfo {
  try {
    const saved = localStorage.getItem(REMEMBERED);
    if (!saved) return OFF;
    const { savedAt, devices } = JSON.parse(saved) as Summary;
    return {
      isLoaded: false,
      isRemembered: true,
      status: { state: "ready", isWaiting: false, savedAt },
      conflicts: [],
      devices,
    };
  } catch {
    return OFF;
  }
}

let info = remembered();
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
      const next: SyncInfo = {
        isLoaded: true,
        isRemembered: false,
        status,
        devices: isOn ? await devicesNow() : [],
        conflicts: isOn && status.questions !== 0 ? await ask("sync.conflicts") : [],
      };
      remember(next);
      set(next);
      // Nobody is waiting for it, and the next one is tomorrow.
      if (status.state === "ready") void report().catch(() => undefined);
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
  // A long round reports every file, and the screens only need to follow a few times a second.
  let lastAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const follow = () => {
    timer = undefined;
    lastAt = Date.now();
    void refreshSync();
  };
  const off = engine.on("sync", () => {
    if (timer) return;
    const wait = lastAt + FOLLOW_EVERY - Date.now();
    if (wait <= 0) follow();
    else timer = setTimeout(follow, wait);
  });
  // Leaving the app saves at once; coming back, or getting the internet back, looks for news.
  const look = async (isBack: boolean) => {
    // A storage that asked for a break is tried again at its own time.
    const { reason } = isBack ? await ask("sync.status").catch(() => ({}) as never) : {};
    if (reason !== "busy") await ask("sync.now", { isAsked: false, isBack }).catch(() => undefined);
    await refreshSync();
  };
  const onVisibility = () => void look(!document.hidden);
  const onOnline = () => void look(true);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  // The desktop app calls this before it quits, and doesn't wait long.
  window.lazyinnSaveNow = async () => {
    if (isSyncOn()) await ask("sync.now", { isAsked: false }).catch(() => undefined);
  };
  void refreshSync();
  return () => {
    off();
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    set(remembered());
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

const KNOWN = "inn.syncDevices";

/**
 * The devices that joined since this was last asked. The ones there when this device itself joined
 * aren't news.
 */
export function newDevices({ isLoaded, status, devices }: SyncInfo): SyncDevice[] {
  if (!isLoaded || status.isFirstRound) return [];
  try {
    if (status.state === "off") {
      localStorage.removeItem(KNOWN);
      return [];
    }
    const saved = localStorage.getItem(KNOWN);
    const ids = devices.map((device) => device.id);
    const known = saved ? (JSON.parse(saved) as string[]) : ids;
    localStorage.setItem(KNOWN, JSON.stringify([...new Set([...known, ...ids])]));
    return devices.filter((device) => !device.isRemoved && !known.includes(device.id));
  } catch {
    // Without a store there is no telling what is new. The list still shows every device.
    return [];
  }
}

export const isSyncOn = (): boolean => info.status.state !== "off";
