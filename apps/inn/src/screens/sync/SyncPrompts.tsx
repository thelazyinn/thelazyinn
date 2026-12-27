import { useEffect, useState } from "react";
import { useEngineEvent } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { askable, newDevices, useSync, watchSync } from "../../lib/sync";
import { useFeedback } from "../../ui/overlays";
import { ConflictList, laterKey } from "./ConflictSheets";
import { Spinner } from "./parts";

const SHOW_LOADING_AFTER = 1000;

/** What sync has to ask or say, whichever screen is open. */
export function SyncPrompts() {
  useEffect(() => watchSync(), []);
  const { toast } = useFeedback();
  useEngineEvent("notice", ({ code }) => {
    if (code === "syncAddons") toast("Some addons couldn't start after syncing.");
    if (code === "syncReplaced") toast("Your other device's choice replaced a change made here.");
  });
  const settings = useSettings();
  // The welcome page shows its own progress while a device joins.
  const isWelcome = settings !== undefined && !settings.finishedSetup;
  return (
    <>
      <NewDevice />
      <Waiting />
      {!isWelcome && <FirstLook />}
    </>
  );
}

/** Says that a device joined, with the way to take it off again. */
function NewDevice() {
  const info = useSync();
  const { toast } = useFeedback();
  useEffect(() => {
    for (const device of newDevices(info)) {
      toast(`${device.name || "A new device"} joined your sync.`, {
        action: { label: "See devices", onPress: () => go("settings", "sync") },
        timeout: 15_000,
      });
    }
  }, [info, toast]);
  return null;
}

/** Asked when the app opens. Stories are asked about when they are opened. */
function Waiting() {
  const conflicts = askable(useSync()).filter((c) => c.kind !== "story");
  const [later, setLater] = useState<string[]>([]);
  const isNews = conflicts.some((c) => !later.includes(laterKey(c)));
  return (
    <ConflictList
      conflicts={conflicts}
      isOpen={isNews}
      onClose={() => setLater(conflicts.map(laterKey))}
    />
  );
}

/** This device joined and hasn't seen all stories yet. Pictures come later and need no message. */
function FirstLook() {
  const { status } = useSync();
  const isLooking =
    status.isFirstRound === true && (status.state === "ready" || status.state === "loading");
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    setIsLong(false);
    if (!isLooking) return;
    const timer = setTimeout(() => setIsLong(true), SHOW_LOADING_AFTER);
    return () => clearTimeout(timer);
  }, [isLooking]);
  if (!isLooking || !isLong) return null;
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-xs items-center gap-3 rounded-card border border-hairline bg-card px-4 text-sm shadow-[var(--shadow-float)] [&_[role=status]]:py-3">
      <Spinner label="Getting your stories" />
      <span>Getting your stories…</span>
    </div>
  );
}
