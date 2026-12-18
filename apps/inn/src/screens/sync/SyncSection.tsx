import type { SyncState } from "@thelazyinn/core";
import { RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { askable, refreshSync, type SyncDevice, useSync } from "../../lib/sync";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { CodeBox } from "./CodeBox";
import { ConflictList } from "./ConflictSheets";
import { StorageForm } from "./StorageForm";
import { type SetupWay, SyncSetup } from "./SyncSetup";

const timeText = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function SyncSection() {
  const { status } = useSync();
  const [way, setWay] = useState<SetupWay>();
  useEffect(() => void refreshSync(), []);

  // The setup stays on screen until the user finishes it, though sync is on halfway through.
  if (way) {
    return (
      <Section title={way === "new" ? "Set up sync" : "Join your other device"}>
        <SyncSetup way={way} onDone={() => setWay(undefined)} />
        <Button look="quiet" size="sm" className="self-start" onClick={() => setWay(undefined)}>
          Close
        </Button>
      </Section>
    );
  }
  if (status.state === "off") {
    return (
      <>
        <Section
          title="Your stories on your other devices"
          help="Everything is encrypted on this device and kept in storage you choose. There is no account with us."
        >
          <Button look="primary" className="self-start" onClick={() => setWay("new")}>
            Set up sync
          </Button>
          <Button className="self-start" onClick={() => setWay("join")}>
            Join my other device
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
      <Code />
      <Storage />
      <Relay />
      <TurnOff />
    </>
  );
}

function words(status: SyncState): string {
  if (status.state === "waiting") return "Unlock your saved keys to sync.";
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
      return "Sync moved to a new code, because a device was removed. Type the new code.";
    case "code":
      return "The saved keys were reset. Type your sync code again.";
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
  const { status } = useSync();
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const [code, setCode] = useState("");
  const { data: name } = useQuery("sync.name", undefined);
  const needsCode = status.reason === "moved" || status.reason === "code";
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
    void work(() => ask("sync.join", { code: code.trim(), name: name ?? "" }));
  };

  return (
    <Section title="Sync is on">
      <p role="status" className={isWrong ? "text-sm text-danger" : "text-sm"}>
        {words(status)}
      </p>
      {status.relay === "old" && (
        <p className="text-[13px] leading-snug text-muted">
          Your relay is out of date, so changes go through storage only.
        </p>
      )}
      {needsCode ? (
        <form className="flex flex-col gap-2" onSubmit={join}>
          <TextInput
            aria-label="Sync code"
            placeholder="Sync code"
            value={code}
            required
            spellCheck={false}
            className="font-mono"
            onChange={(event) => setCode(event.target.value)}
          />
          <Button look="primary" type="submit" isBusy={isBusy} className="self-start">
            Use this code
          </Button>
        </form>
      ) : (
        <Button
          className="self-start"
          isBusy={isBusy}
          onClick={() => void work(() => ask("sync.now"))}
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
  const { attempt, confirm, toast } = useFeedback();
  const [isShowingCode, setIsShowingCode] = useState(false);

  const allow = (device: SyncDevice) =>
    attempt(async () => {
      await ask("sync.allow", { deviceId: device.id });
      await refreshSync();
    });
  const remove = async (device: SyncDevice) => {
    const yes = await confirm({
      title: `Remove ${device.name}?`,
      text: "It stops getting your changes. A new sync code is made, and your other devices need it. What is already on that device stays there.",
      yes: "Remove",
      isDanger: true,
    });
    if (!yes) return;
    await attempt(async () => {
      await ask("sync.removeDevice", { deviceId: device.id });
      await refreshSync();
      toast(`${device.name} removed`);
      setIsShowingCode(true);
    });
  };
  const shown = devices.filter((device) => !device.isRemoved);

  return (
    <Section title="Devices">
      <ul className="flex flex-col gap-3">
        <li className="text-sm">
          <span className="block break-words">{name}</span>
          <span className="text-muted">This device</span>
        </li>
        {shown.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-sm">
              <span className="block break-words">{device.name || "A new device"}</span>
              <span className="text-muted">
                {device.isAllowed ? `Last used ${timeText(device.lastSeenAt)}` : "Not allowed yet"}
              </span>
            </span>
            {!device.isAllowed && (
              <Button look="tint" size="sm" onClick={() => void allow(device)}>
                Allow
              </Button>
            )}
            <Button look="danger" size="sm" onClick={() => void remove(device)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="text-[13px] leading-snug text-muted">
          No other device yet. Choose "Join my other device" there and type this device's code.
        </p>
      )}
      <Sheet
        isOpen={isShowingCode}
        onClose={() => setIsShowingCode(false)}
        title="Your new sync code"
        description="Type it on your other devices. They pause until you do."
      >
        <CodeBox />
      </Sheet>
    </Section>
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

function Code() {
  const [isShown, setIsShown] = useState(false);
  return (
    <Section title="Sync code">
      {isShown ? (
        <CodeBox />
      ) : (
        <Button className="self-start" onClick={() => setIsShown(true)}>
          Show the code
        </Button>
      )}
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
      toast(draft.trim() ? "Custom relay saved for new sync codes" : "Custom relay cleared");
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
              : "None set for new sync codes."}
          </p>
          <Button className="self-start" onClick={open}>
            {data.address ? "Change relay" : "Use a custom relay"}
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
