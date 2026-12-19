import { useEffect, useState } from "react";
import { ask, useEngineEvent } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { askable, refreshSync, useSync, watchSync } from "../../lib/sync";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { ConflictList, laterKey } from "./ConflictSheets";
import { fillWords } from "./fillWords";
import { ProgressBar, Spinner, useTimeNote } from "./parts";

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
      {!isWelcome && <LoadingMessages />}
      {!isWelcome && <Filling />}
    </>
  );
}

function NewDevice() {
  const { devices } = useSync();
  const { attempt } = useFeedback();
  const [later, setLater] = useState<string[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const device = devices.find((d) => !d.isAllowed && !d.isRemoved && !later.includes(d.id));
  const notNow = () => device && setLater((ids) => [...ids, device.id]);
  const allow = async () => {
    if (!device) return;
    setIsBusy(true);
    await attempt(async () => {
      await ask("sync.allow", { deviceId: device.id });
      await refreshSync();
    });
    setIsBusy(false);
  };
  return (
    <Sheet
      isOpen={device !== undefined}
      onClose={notNow}
      title="Allow this new device?"
      description={`${device?.name || "A new device"} joined with your sync passphrase. If that wasn't you, choose Not now, then reset your passphrase under Settings, Sync, because whoever has it can read your stories.`}
      footer={
        <>
          <Button look="quiet" disabled={isBusy} onClick={notNow}>
            Not now
          </Button>
          <Button look="primary" isBusy={isBusy} onClick={() => void allow()}>
            Allow
          </Button>
        </>
      }
    />
  );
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

/** A new device being sent everything by another one. */
function Filling() {
  const { fill } = useSync().status;
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const note = useTimeNote(fill?.isFiles ? "files" : "items", fill?.done, fill?.total);
  if (!fill) return null;
  const fillFromStorage = async () => {
    setIsBusy(true);
    await attempt(async () => {
      await ask("sync.fillFromStorage");
      await refreshSync();
    });
    setIsBusy(false);
  };
  return (
    <div className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-sm flex-col gap-2 rounded-xl border border-hairline bg-card p-4 text-sm shadow-[var(--shadow-float)]">
      <p role="status">
        {fillWords(fill)}
        {note && <span className="block text-muted">{note}</span>}
      </p>
      <ProgressBar
        value={fill.isWaiting || fill.total === 0 ? undefined : fill.done / fill.total}
        label="Getting everything from your other device"
      />
      <Button
        look="quiet"
        size="sm"
        className="self-start"
        isBusy={isBusy}
        onClick={fillFromStorage}
      >
        My other device isn't available
      </Button>
    </div>
  );
}

function LoadingMessages() {
  const { state, fill } = useSync().status;
  const isLoading = state === "loading" && !fill;
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    setIsLong(false);
    if (!isLoading) return;
    const timer = setTimeout(() => setIsLong(true), SHOW_LOADING_AFTER);
    return () => clearTimeout(timer);
  }, [isLoading]);
  if (!isLoading || !isLong) return null;
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-xs items-center gap-3 rounded-xl border border-hairline bg-card px-4 text-sm shadow-[var(--shadow-float)] [&_[role=status]]:py-3">
      <Spinner label="Loading your messages" />
      <span>Loading your messages…</span>
    </div>
  );
}
