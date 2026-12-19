import type { SyncState } from "@thelazyinn/core";
import { RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { deviceKind } from "../../lib/device";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { normalizePassphrase } from "../../lib/passphrase";
import { askable, refreshSync, type SyncDevice, useSync } from "../../lib/sync";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { ConflictList } from "./ConflictSheets";
import { DeviceIcon, kindWords } from "./DeviceIcon";
import {
  ChoosePassphrase,
  canUse,
  EnterPassphrase,
  newChoice,
  type PassphraseChoice,
  resolveChoice,
} from "./PassphraseFields";
import { Actions, ActivityLine, Step, Steps } from "./parts";
import { StorageForm } from "./StorageForm";
import { SyncSetup } from "./SyncSetup";

const timeText = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function SyncSection() {
  const { status, isLoaded, isRemembered } = useSync();
  const [isSettingUp, setIsSettingUp] = useState(false);
  const isOn = status.state !== "off";
  useEffect(() => void refreshSync(), []);
  // While this screen is open, a device that is being added is heard at once.
  useEffect(() => {
    if (!isOn) return;
    // Only the instant prompt depends on this: the device is found by looking at storage anyway.
    void ask("sync.listen", { on: true }).catch(() => undefined);
    return () => void ask("sync.listen", { on: false }).catch(() => undefined);
  }, [isOn]);

  // The setup stays on screen until the user finishes it, though sync is on halfway through.
  if (isSettingUp) {
    return (
      <Section title="Set up sync">
        <SyncSetup onDone={() => setIsSettingUp(false)} onCancel={() => setIsSettingUp(false)} />
      </Section>
    );
  }
  if (!isLoaded && !isRemembered) return <Loading />;
  if (status.state === "off") {
    return (
      <>
        <Section
          title="Your stories on your other devices"
          help="Everything is encrypted on this device and kept in storage you choose. There is no account with us."
        >
          <Button look="primary" className="self-start" onClick={() => setIsSettingUp(true)}>
            Set up sync
          </Button>
        </Section>
        <Relay />
      </>
    );
  }
  return (
    <>
      <Status />
      <Questions />
      <Devices />
      <Duplicates />
      <Passphrase />
      <Keys />
      <Storage />
      <Relay />
      <TurnOff />
    </>
  );
}

function words(status: SyncState): string {
  if (status.state === "waiting") return "Unlock your saved keys to sync.";
  if (status.activity && status.state === "ready") return "Syncing…";
  if (status.fill) return "Getting everything from your other device.";
  if (status.state === "loading") return "Loading your messages…";
  if (status.state === "ready") {
    if (status.isWaiting) return "Some changes are still to be saved.";
    return status.savedAt ? `Saved to storage ${timeText(status.savedAt)}.` : "Up to date.";
  }
  switch (status.reason) {
    case "denied":
      return "The storage asked you to sign in again. Connect it again below.";
    case "moved":
      return "Sync moved to a new key, because a device was removed or the passphrase was reset. Enter your passphrase.";
    case "removed":
      return "This device was removed from sync, so it no longer gets your stories. What is already here stays here.";
    case "code":
      return "The saved keys were reset. Enter your sync passphrase again.";
    case "storage":
      return "Enter where to sync to again.";
    case "copy":
      return "This is an older copy of your data. Turn sync off and join again.";
    case "newer":
      return "A newer version of the app wrote this. Update to carry on syncing.";
    case "offline":
      return "The storage can't be reached. Changes wait on this device.";
    case "busy":
      return "The storage asked for a short break. Trying again soon.";
    case "full":
      return "The storage is full. Changes wait on this device.";
    case "apply":
      return `Something that arrived couldn't be saved here. ${status.message ?? ""}`;
    default:
      return `Sync ran into a problem. ${status.message ?? ""}`;
  }
}

function Status() {
  const { status, isLoaded } = useSync();
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const { data: name } = useQuery("sync.name", undefined);
  const needsPassphrase = status.reason === "moved" || status.reason === "code";
  const isWrong = status.state === "problem" || status.state === "paused";

  const work = async (run: () => Promise<unknown>) => {
    setIsBusy(true);
    await attempt(async () => {
      await run();
      await refreshSync();
    });
    setIsBusy(false);
  };
  const join = (event: FormEvent) => {
    event.preventDefault();
    void work(() =>
      status.reason === "moved"
        ? ask("sync.rejoin", { passphrase: normalizePassphrase(passphrase) })
        : ask("sync.join", {
            passphrase: normalizePassphrase(passphrase),
            name: name ?? "",
            kind: deviceKind(),
          }),
    );
  };

  return (
    <Section title="Sync is on">
      <p role="status" className={isWrong ? "text-sm text-danger" : "text-sm"}>
        {isLoaded ? words(status) : "Checking…"}
      </p>
      <ActivityLine activity={status.activity} />
      {status.relay === "old" && (
        <p className="text-[13px] leading-snug text-muted">
          Your relay is out of date, so changes go through storage only.
        </p>
      )}
      {status.reason === "removed" ? (
        <>
          <p className="text-[13px] leading-snug text-muted">
            To sync this device again, turn sync off here, then join again. Your other device has to
            allow it once more.
          </p>
          <Button
            className="self-start"
            isBusy={isBusy}
            onClick={() => void work(() => ask("sync.leave", { deleteCopy: false }))}
          >
            Turn off sync here
          </Button>
        </>
      ) : needsPassphrase ? (
        <form className="flex flex-col gap-2" onSubmit={join}>
          <EnterPassphrase value={passphrase} onChange={setPassphrase} />
          <Button look="primary" type="submit" isBusy={isBusy} className="self-start">
            Continue
          </Button>
        </form>
      ) : (
        <Button
          className="self-start"
          isBusy={isBusy}
          onClick={() => void work(() => ask("sync.now", { isAsked: true }))}
        >
          <RefreshCw aria-hidden />
          Sync now
        </Button>
      )}
    </Section>
  );
}

function Questions() {
  const info = useSync();
  const [isOpen, setIsOpen] = useState(false);
  const mine = askable(info);
  const stories = mine.filter((c) => c.kind === "story");
  const rest = mine.filter((c) => c.kind !== "story");
  const elsewhere = info.conflicts.length - mine.length;
  if (info.conflicts.length === 0) return null;
  return (
    <Section title="Changed on two devices">
      {stories.map((story) => (
        <Button key={story.item} className="self-start" onClick={() => go("story", story.id)}>
          <span className="max-w-64 truncate">{story.title || "Untitled"}</span>
        </Button>
      ))}
      {rest.length > 0 && (
        <Button className="self-start" onClick={() => setIsOpen(true)}>
          Choose for {rest.length === 1 ? "1 other thing" : `${rest.length} other things`}
        </Button>
      )}
      {elsewhere > 0 && (
        <p className="text-[13px] leading-snug text-muted">
          {elsewhere === 1 ? "1 thing waits" : `${elsewhere} things wait`} for a choice on another
          device.
        </p>
      )}
      <ConflictList conflicts={rest} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </Section>
  );
}

function Devices() {
  const { devices } = useSync();
  const { data: name } = useQuery("sync.name", undefined);
  const { attempt, toast } = useFeedback();
  const [removing, setRemoving] = useState<SyncDevice>();
  const [passphrase, setPassphrase] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const allow = (device: SyncDevice) =>
    attempt(async () => {
      await ask("sync.allow", { deviceId: device.id });
      await refreshSync();
    });
  const remove = async (event: FormEvent) => {
    event.preventDefault();
    if (!removing) return;
    setIsBusy(true);
    const done = await attempt(async () => {
      await ask("sync.removeDevice", {
        deviceId: removing.id,
        passphrase: normalizePassphrase(passphrase),
      });
      await refreshSync();
    });
    setIsBusy(false);
    if (!done) return;
    toast(`${removing.name} removed`);
    setRemoving(undefined);
    setPassphrase("");
  };
  const shown = devices.filter((device) => !device.isRemoved);

  return (
    <Section title="Devices">
      <ul className="flex flex-col gap-3">
        <li className="flex items-start gap-2 text-sm">
          <DeviceIcon kind={deviceKind()} />
          <span className="min-w-0 flex-1">
            <span className="block break-words">{name}</span>
            <span className="text-muted">This device · {kindWords(deviceKind())}</span>
          </span>
        </li>
        {shown.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center gap-2">
            <DeviceIcon kind={device.kind} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block break-words">{device.name || "A new device"}</span>
              <span className="text-muted">
                {device.kind ? `${kindWords(device.kind)} · ` : ""}
                {device.isAllowed ? `Last used ${timeText(device.lastSeenAt)}` : "Not allowed yet"}
              </span>
            </span>
            {!device.isAllowed && (
              <Button look="tint" size="sm" onClick={() => void allow(device)}>
                Allow
              </Button>
            )}
            <Button look="danger" size="sm" onClick={() => setRemoving(device)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="text-[13px] leading-snug text-muted">
          No other device yet. On the other device, choose Set up sync, sign in to the same storage
          and enter your passphrase. It shows up here to allow.
        </p>
      )}
      <Sheet
        isOpen={removing !== undefined}
        onClose={() => setRemoving(undefined)}
        isDismissible={!isBusy}
        title={
          isBusy
            ? `Removing ${removing?.name ?? "this device"}`
            : `Remove ${removing?.name ?? "this device"}?`
        }
        description={
          isBusy
            ? "Keep this open until it finishes. Nothing is lost if it takes a while."
            : "It stops getting your changes. Everything moves to a new key. Your other devices ask for your passphrase once. What is already on that device stays there. If its owner knows your passphrase they can join again, so reset the passphrase when you don't trust them."
        }
      >
        {isBusy ? (
          <Removing />
        ) : (
          <form className="flex flex-col gap-5" onSubmit={(event) => void remove(event)}>
            <EnterPassphrase
              value={passphrase}
              onChange={setPassphrase}
              help="Your sync passphrase is needed to move to the new key."
            />
            <Actions>
              <Button look="danger" type="submit">
                Remove
              </Button>
              <Button look="quiet" onClick={() => setRemoving(undefined)}>
                Cancel
              </Button>
            </Actions>
          </form>
        )}
      </Sheet>
    </Section>
  );
}

/** What happens while a device is removed: the old files go, then everything is saved again under a new key. */
function Removing() {
  const { status } = useSync();
  const step = status.activity?.step;
  const isClearing = step === undefined || step === "removing";
  return (
    <Steps>
      <Step state="done" title="Passphrase checked" />
      <Step state={isClearing ? "active" : "done"} title="Closing the old key">
        {isClearing && <ActivityLine activity={status.activity} />}
      </Step>
      <Step state={isClearing ? "waiting" : "active"} title="Saving everything under the new key">
        {!isClearing && <ActivityLine activity={status.activity} />}
      </Step>
    </Steps>
  );
}

/** Starter characters are made on each device, so two devices can bring the same one twice. */
function Duplicates() {
  const { data, reload } = useQuery("sync.duplicates", undefined, ["characters", "chats"]);
  const { attempt } = useFeedback();
  if (!data?.length) return null;
  return (
    <Section title="Here twice" help="The same character came from two devices.">
      <ul className="flex flex-col gap-3">
        {data.map((found) => (
          <li key={found.removeId} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-sm break-words">{found.name}</span>
            <Button
              size="sm"
              onClick={() =>
                void attempt(async () => {
                  await ask("characters.delete", { id: found.removeId });
                  await reload();
                })
              }
            >
              Remove the second one
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Passphrase() {
  const [isOpen, setIsOpen] = useState(false);
  const [isLost, setIsLost] = useState(false);
  const [current, setCurrent] = useState("");
  const [choice, setChoice] = useState<PassphraseChoice>(newChoice);
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const { status } = useSync();
  const { attempt, toast } = useFeedback();
  const close = () => {
    setIsOpen(false);
    setIsLost(false);
    setCurrent("");
    setError(undefined);
    setChoice(newChoice());
  };
  const change = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setIsBusy(true);
    try {
      const resolved = await resolveChoice(choice);
      if ("error" in resolved) return setError(resolved.error);
      const done = await attempt(() =>
        isLost
          ? ask("sync.resetPassphrase", { next: resolved.passphrase })
          : ask("sync.changePassphrase", {
              current: normalizePassphrase(current),
              next: resolved.passphrase,
            }),
      );
      if (!done) return;
      toast(
        isLost
          ? "Passphrase reset. Type the new one on your other devices."
          : "Passphrase changed. Your other devices carry on.",
      );
      close();
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <Section
      title="Sync passphrase"
      help="Locks the key that opens your stories. You type it once on each new device."
    >
      <Button className="self-start" onClick={() => setIsOpen(true)}>
        Change passphrase
      </Button>
      <Sheet
        isOpen={isOpen}
        isDismissible={!isBusy}
        onClose={() => !isBusy && close()}
        title={isLost ? "Reset your sync passphrase" : "Change your sync passphrase"}
        description={
          isLost
            ? "Only for a passphrase you no longer have."
            : "Your other devices keep working without doing anything."
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(event) => void change(event)}>
          {isLost ? (
            <p
              role="alert"
              className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-[13px] leading-snug text-danger"
            >
              Every other device stops syncing until you type the new passphrase on it. Their
              stories stay on them, and sync carries on once they have the new one.
            </p>
          ) : (
            <EnterPassphrase
              label="Your current passphrase"
              value={current}
              onChange={setCurrent}
            />
          )}
          <ChoosePassphrase choice={choice} onChange={setChoice} />
          {error && (
            <p role="alert" className="text-[13px] leading-snug text-danger">
              {error}
            </p>
          )}
          {isBusy && <ActivityLine activity={status.activity} />}
          <Actions>
            <Button
              look={isLost ? "danger" : "primary"}
              type="submit"
              isBusy={isBusy}
              disabled={!canUse(choice)}
            >
              {isLost ? "Reset and sign other devices out" : "Change passphrase"}
            </Button>
            <Button
              look="quiet"
              type="button"
              disabled={isBusy}
              onClick={() => {
                setIsLost(!isLost);
                setError(undefined);
              }}
            >
              {isLost ? "I do remember it" : "I don't remember it"}
            </Button>
          </Actions>
        </form>
      </Sheet>
    </Section>
  );
}

function Keys() {
  const { data: isOn, reload } = useQuery("sync.secrets", undefined, ["settings"]);
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const change = async (on: boolean) => {
    setIsBusy(true);
    await attempt(async () => {
      await ask("sync.setSecrets", { on });
      await reload();
    });
    setIsBusy(false);
  };
  return (
    <Section title="API keys and addon secrets">
      <Toggle
        label="Sync API keys and addon secrets"
        help="Off by default, and the same on every device. Keys travel locked with the sync code, so anyone who has both your passphrase and your storage can read them. Services on this device or your own network are never sent. Turning this off removes the copies from storage; keys stay on the devices that have them."
        checked={isOn === true}
        disabled={isBusy || isOn === undefined}
        onChange={(on) => void change(on)}
      />
    </Section>
  );
}

const STORAGE_NAMES = { drive: "Google Drive", webdav: "WebDAV", s3: "S3", addon: "Addon" };

function Storage() {
  const { status } = useSync();
  const { data: saved, reload } = useQuery("sync.storage", undefined);
  const [isChanging, setIsChanging] = useState(false);
  const mustEnter = status.reason === "denied" || status.reason === "storage";
  if (saved === undefined) return null;
  return (
    <Section title="Storage">
      {saved && (
        <p className="text-sm break-words">
          {STORAGE_NAMES[saved.kind]}
          <span className="block text-muted">
            {saved.kind === "drive"
              ? "Hidden app folder"
              : saved.kind === "addon"
                ? saved.name
                : saved.kind === "webdav"
                  ? `${saved.name} at ${saved.url}`
                  : saved.bucket}
          </span>
        </p>
      )}
      {isChanging || mustEnter ? (
        <StorageForm
          saved={saved}
          onDone={() => {
            setIsChanging(false);
            void reload();
          }}
        />
      ) : (
        <Button className="self-start" onClick={() => setIsChanging(true)}>
          Change
        </Button>
      )}
    </Section>
  );
}

function Relay() {
  const { data, reload } = useQuery("sync.relay", undefined);
  const { attempt, toast } = useFeedback();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  if (data === undefined) return null;

  const open = () => {
    setDraft(data.address);
    setIsEditing(true);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    const ok = await attempt(async () => {
      await ask("sync.setRelay", { address: draft });
      await reload();
    });
    setIsBusy(false);
    if (ok) {
      setIsEditing(false);
      toast(
        draft.trim() ? "Relay saved for new sync codes" : "New sync codes will use storage alone",
      );
    }
  };
  const reset = async () => {
    setIsBusy(true);
    const ok = await attempt(async () => {
      await ask("sync.setRelay", { address: null });
      await reload();
    });
    setIsBusy(false);
    if (ok) {
      setIsEditing(false);
      toast("Relay reset to default");
    }
  };

  return (
    <Section
      title="Relay"
      help="Passes encrypted changes between open devices so replies arrive quickly. The address is saved inside new sync codes; without one, devices sync through storage alone."
    >
      {data.active && (
        <p className="text-sm break-words">
          Active: <span className="font-mono text-muted">{data.active}</span>
        </p>
      )}
      {isEditing ? (
        <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
          <Field label="Relay address for new codes" help="Leave empty to use storage alone.">
            {(id) => (
              <TextInput
                id={id}
                value={draft}
                placeholder="relay.example.com"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => setDraft(event.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" isBusy={isBusy}>
              Save relay
            </Button>
            {data.isCustom && (
              <Button look="quiet" type="button" isBusy={isBusy} onClick={() => void reset()}>
                Reset to default
              </Button>
            )}
            <Button look="quiet" type="button" onClick={() => setIsEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="text-sm break-words text-muted">
            {data.address
              ? `${data.address}${data.isCustom ? " (custom)" : ""}`
              : data.isCustom
                ? "Off for new sync codes (storage alone)."
                : "None set for new sync codes."}
          </p>
          <Button className="self-start" onClick={open}>
            {data.address || data.isCustom ? "Change relay" : "Use a custom relay"}
          </Button>
        </>
      )}
    </Section>
  );
}

function TurnOff() {
  const [isAsking, setIsAsking] = useState(false);
  const [deleteCopy, setDeleteCopy] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const { attempt, toast } = useFeedback();
  const turnOff = async () => {
    setIsBusy(true);
    const done = await attempt(() => ask("sync.leave", { deleteCopy }));
    setIsBusy(false);
    if (!done) return;
    setIsAsking(false);
    toast("Sync is off on this device");
    await refreshSync();
  };
  return (
    <Section>
      <Button look="danger" className="self-start" onClick={() => setIsAsking(true)}>
        Turn off sync
      </Button>
      <Sheet
        isOpen={isAsking}
        onClose={() => !isBusy && setIsAsking(false)}
        title="Turn off sync?"
        description="Your stories stay on this device and on your others."
        footer={
          <>
            <Button look="quiet" disabled={isBusy} onClick={() => setIsAsking(false)}>
              Cancel
            </Button>
            <Button look="danger" isBusy={isBusy} onClick={() => void turnOff()}>
              Turn off
            </Button>
          </>
        }
      >
        <Toggle
          label="Also delete the copy in storage"
          help="Do this when no device of yours syncs any more. One that still does would upload it again."
          checked={deleteCopy}
          onChange={setDeleteCopy}
        />
      </Sheet>
    </Section>
  );
}
