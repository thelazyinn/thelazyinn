import type { SyncState } from "@thelazyinn/core";
import { RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { deviceKind } from "../../lib/device";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { normalizePassphrase } from "../../lib/passphrase";
import { askable, CAN_REPORT, refreshSync, type SyncDevice, useSync } from "../../lib/sync";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { ConflictList } from "./ConflictSheets";
import { DeviceIcon, kindWords } from "./DeviceIcon";
import {
  ChoosePassword,
  EnterPassword,
  type NewPassword,
  NO_PASSWORD,
  readPassword,
} from "./PassphraseFields";
import { Actions, ActivityLine, Problem } from "./parts";
import { ReportToggle } from "./ReportToggle";
import { StorageForm } from "./StorageForm";
import { SyncSetup } from "./SyncSetup";

const timeText = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function SyncSection() {
  const { status, isLoaded, isRemembered } = useSync();
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [passwordTask, setPasswordTask] = useState<PasswordTask>();
  const isOn = status.state !== "off";
  useEffect(() => void refreshSync(), []);
  // While this screen is open, a device that is being added is heard at once.
  useEffect(() => {
    if (!isOn) return;
    // Only seeing it at once depends on this: the device is found by looking at storage anyway.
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
          variant="plain"
          help="Your stories are kept in storage you choose. There is no account with us."
        >
          {status.reason === "removed" && (
            <p role="status" className="text-sm">
              Sync was turned off on this device from another of your devices. Your stories are
              still here.
            </p>
          )}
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
      <Password task={passwordTask} setTask={setPasswordTask} />
      <Keys onAddPassword={() => setPasswordTask("add")} />
      <Storage />
      <Relay />
      {CAN_REPORT && (
        <Section title="Anonymous report">
          <ReportToggle />
        </Section>
      )}
      <TurnOff />
    </>
  );
}

type Told = { title: string; text: string; needsYou?: boolean };

/** Up to date, syncing, trying again by itself, or waiting for the person. */
function tell(status: SyncState): Told {
  const needsYou = (text: string): Told => ({ title: "Needs you", text, needsYou: true });
  const again = (text: string): Told => ({ title: "Trying again", text });
  if (status.state === "waiting") return needsYou("Unlock your saved keys to sync.");
  if (status.state === "ready" || status.state === "loading") {
    if (status.isFirstRound) {
      return { title: "Syncing", text: "Looking for the stories from your other device." };
    }
    if (status.activity || status.isWaiting || status.state === "loading") {
      return {
        title: "Syncing",
        text: status.state === "loading" ? "Some pictures are still arriving." : "Saving changes.",
      };
    }
    const saved = status.savedAt ? `Last saved ${timeText(status.savedAt)}.` : "";
    return { title: "Up to date", text: saved };
  }
  switch (status.reason) {
    case "denied":
      return needsYou("Your storage asked you to sign in again.");
    case "moved":
      return needsYou("The sync password was changed on another device.");
    case "code":
      return needsYou("The saved keys on this device were reset, so it has to join again.");
    case "storage":
      return needsYou("Enter where to sync to again.");
    case "copy":
      return needsYou("This is an older copy of your data. Turn sync off and join again.");
    case "newer":
      return needsYou("A newer version of the app wrote this. Update to carry on syncing.");
    case "full":
      return needsYou("The storage is full. Make room there. Changes wait on this device.");
    case "offline":
      return again("The storage can't be reached. Changes wait on this device.");
    case "busy":
      return again("The storage asked for a short break.");
    case "apply":
      return again(`Something that arrived couldn't be saved here. ${status.message ?? ""}`);
    default:
      return again(`Sync ran into a problem. ${status.message ?? ""}`);
  }
}

function Status() {
  const { status, isLoaded } = useSync();
  const { data: saved } = useQuery("sync.storage", undefined, ["settings"]);
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const { title, text, needsYou } = tell(status);
  const work = async (run: () => Promise<unknown>) => {
    setIsBusy(true);
    await attempt(async () => {
      await run();
      await refreshSync();
    });
    setIsBusy(false);
  };
  const isJoining = status.reason === "moved" || status.reason === "code";
  return (
    <Section title={isLoaded ? title : "Checking…"}>
      {isLoaded && (
        <p role="status" className={needsYou ? "text-sm text-danger" : "text-sm"}>
          {text}
        </p>
      )}
      {saved?.kind === "drive" && saved.account && (
        <p className="text-label leading-snug break-words text-muted">
          Google Drive, {saved.account}
        </p>
      )}
      <ActivityLine activity={status.activity} />
      {status.relay === "old" && (
        <p className="text-label leading-snug text-muted">
          Your relay is out of date, so changes go through storage only.
        </p>
      )}
      {isJoining ? (
        <JoinAgain isMoved={status.reason === "moved"} />
      ) : status.reason === "denied" && saved?.kind === "drive" ? (
        <Button
          look="primary"
          className="self-start"
          isBusy={isBusy}
          onClick={() => void work(() => ask("sync.connect", { kind: "drive" }))}
        >
          Sign in to Google again
        </Button>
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

/** The others have a new password, or this device lost what it knew. */
function JoinAgain({ isMoved }: { isMoved: boolean }) {
  const { data: found, error: failed, reload } = useQuery("sync.probe", undefined);
  const { data: name } = useQuery("sync.name", undefined);
  const { attempt } = useFeedback();
  const [password, setPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  if (failed) {
    return (
      <Button className="self-start" onClick={() => void reload()}>
        Try again
      </Button>
    );
  }
  if (!found) return null;
  const join = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    const passphrase = found.isLocked ? normalizePassphrase(password) : null;
    const isJoined = await attempt(async () => {
      if (isMoved) await ask("sync.rejoin", { passphrase });
      else await ask("sync.join", { passphrase, name: name ?? "", kind: deviceKind() });
      await refreshSync();
    });
    // Another device may have added a password or taken it off since the storage was looked at.
    if (!isJoined) await reload();
    setIsBusy(false);
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => void join(event)}>
      {found.isLocked ? (
        <EnterPassword value={password} onChange={setPassword} />
      ) : (
        isMoved && (
          <p className="text-label leading-snug text-muted">
            The password was taken off, so anyone who gets into your storage could read your
            stories. Carry on only if that was you.
          </p>
        )
      )}
      <Button look="primary" type="submit" isBusy={isBusy} className="self-start">
        {found.isLocked ? "Continue" : isMoved ? "Carry on without a password" : "Join again"}
      </Button>
    </form>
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
    <Section title="Changed on two devices" variant="plain">
      {stories.map((story) => (
        <Button key={story.item} className="self-start" onClick={() => go("story", story.id)}>
          <span className="max-w-[16rem] truncate">{story.title || "Untitled"}</span>
        </Button>
      ))}
      {rest.length > 0 && (
        <Button className="self-start" onClick={() => setIsOpen(true)}>
          Choose for {rest.length === 1 ? "1 other thing" : `${rest.length} other things`}
        </Button>
      )}
      {elsewhere > 0 && (
        <p className="text-label leading-snug text-muted">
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
  const [isBusy, setIsBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    setIsBusy(true);
    const done = await attempt(async () => {
      await ask("sync.removeDevice", { deviceId: removing.id });
      await refreshSync();
    });
    setIsBusy(false);
    if (!done) return;
    toast(`${removing.name} removed`);
    setRemoving(undefined);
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
                {`Last used ${timeText(device.lastSeenAt)}`}
              </span>
            </span>
            <Button look="danger" size="sm" onClick={() => setRemoving(device)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="text-label leading-snug text-muted">
          No other device yet. On the other device, choose Set up sync and sign in to the same
          storage. It shows up here.
        </p>
      )}
      <Sheet
        isOpen={removing !== undefined}
        onClose={() => setRemoving(undefined)}
        isDismissible={!isBusy}
        title={`Remove ${removing?.name || "this device"}?`}
        description="Sync turns itself off there the next time the app is opened, if it has version 0.4 or newer. Its stories stay on it. Pictures it hasn't finished saving won't reach your other devices."
        footer={
          <>
            <Button look="quiet" disabled={isBusy} onClick={() => setRemoving(undefined)}>
              Cancel
            </Button>
            <Button look="danger" isBusy={isBusy} onClick={() => void remove()}>
              Remove
            </Button>
          </>
        }
      />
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

type PasswordTask = "add" | "change" | "reset" | "remove";

const PASSWORD_TASKS: Record<PasswordTask, { title: string; about: string; done: string }> = {
  add: {
    title: "Add a sync password",
    about:
      "Everything in your storage is saved again, locked with this password. Your other devices ask for it once.",
    done: "Password added. Type it once on your other devices.",
  },
  change: {
    title: "Change your sync password",
    about: "Your other devices carry on without doing anything.",
    done: "Password changed. Your other devices carry on.",
  },
  reset: {
    title: "Set a new sync password",
    about:
      "For a password you no longer have. Everything in your storage is saved again under the new one, and your other devices stop syncing until you type it there.",
    done: "New password set. Type it once on your other devices.",
  },
  remove: {
    title: "Turn the password off?",
    about:
      "Everything in your storage is saved again without it, and your other devices ask you to agree once. Anyone who gets into your storage could then read your stories. API keys stop syncing.",
    done: "Password turned off. Agree to it once on your other devices.",
  },
};

function Password({
  task,
  setTask,
}: {
  task: PasswordTask | undefined;
  setTask: (next: PasswordTask | undefined) => void;
}) {
  const { data: hasPassword } = useQuery("sync.hasPassphrase", undefined, ["settings"]);
  const { status } = useSync();
  const { attempt, toast } = useFeedback();
  const [current, setCurrent] = useState("");
  const [chosen, setChosen] = useState<NewPassword>(NO_PASSWORD);
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  if (hasPassword === undefined) return null;
  const open = (next?: PasswordTask) => {
    setTask(next);
    setCurrent("");
    setChosen(NO_PASSWORD);
    setError(undefined);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!task) return;
    setError(undefined);
    const read = task === "remove" ? { password: "" } : readPassword(chosen);
    if ("error" in read) return setError(read.error);
    setIsBusy(true);
    const isDone = await attempt(async () => {
      if (task === "remove") await ask("sync.removePassphrase");
      else if (task === "change") {
        await ask("sync.changePassphrase", {
          current: normalizePassphrase(current),
          next: read.password,
        });
      } else await ask("sync.resetPassphrase", { next: read.password });
      await refreshSync();
    });
    setIsBusy(false);
    if (!isDone) return;
    toast(PASSWORD_TASKS[task].done);
    open();
  };
  return (
    <Section
      title="Sync password"
      variant="plain"
      help={
        hasPassword
          ? "Only this password opens what is in your storage. You type it once on each new device."
          : "None. Anyone who gets into your storage, the company that runs it included, could read your stories."
      }
    >
      <div className="flex flex-wrap gap-2">
        {hasPassword ? (
          <>
            <Button onClick={() => open("change")}>Change password</Button>
            <Button look="quiet" onClick={() => open("remove")}>
              Turn it off
            </Button>
          </>
        ) : (
          <Button onClick={() => open("add")}>Add a password</Button>
        )}
      </div>
      <Sheet
        isOpen={task !== undefined}
        isDismissible={!isBusy}
        onClose={() => !isBusy && open()}
        title={task ? PASSWORD_TASKS[task].title : ""}
        description={task ? PASSWORD_TASKS[task].about : ""}
      >
        <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
          {task === "change" && (
            <EnterPassword label="Your current password" value={current} onChange={setCurrent} />
          )}
          {task !== "remove" && <ChoosePassword value={chosen} onChange={setChosen} />}
          <Problem error={error} />
          {isBusy && <ActivityLine activity={status.activity} />}
          <Actions>
            <Button
              look={task === "remove" || task === "reset" ? "danger" : "primary"}
              type="submit"
              isBusy={isBusy}
            >
              {task === "remove" ? "Turn it off" : "Save password"}
            </Button>
            {task === "change" && (
              <Button look="quiet" type="button" disabled={isBusy} onClick={() => open("reset")}>
                I don't remember it
              </Button>
            )}
          </Actions>
        </form>
      </Sheet>
    </Section>
  );
}

function Keys({ onAddPassword }: { onAddPassword: () => void }) {
  const { data: isOn, reload } = useQuery("sync.secrets", undefined, ["settings"]);
  const { data: hasPassword } = useQuery("sync.hasPassphrase", undefined, ["settings"]);
  const { attempt, confirm } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const change = async (on: boolean) => {
    if (on && hasPassword === false) {
      const yes = await confirm({
        title: "Add a sync password first",
        text: "It locks your API keys in your storage, so that only you can open them. Once it is set, turn this on.",
        yes: "Add a password",
      });
      if (yes) onAddPassword();
      return;
    }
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
        help={
          hasPassword === false
            ? "Needs a sync password, so that only you can open your keys."
            : "The same on every device. Your sync password locks them, so anyone who has both it and your storage can read them. Services on this device or your own network are never sent. Turning this off removes the copies from storage; keys stay on the devices that have them."
        }
        checked={isOn === true}
        disabled={isBusy || isOn === undefined || hasPassword === undefined}
        onChange={(on) => void change(on)}
      />
    </Section>
  );
}

const STORAGE_NAMES = { drive: "Google Drive", webdav: "WebDAV", s3: "S3" };

function Storage() {
  const { status } = useSync();
  const { data: saved, reload } = useQuery("sync.storage", undefined, ["settings"]);
  const [isChanging, setIsChanging] = useState(false);
  const mustEnter =
    (status.reason === "denied" && saved?.kind !== "drive") || status.reason === "storage";
  if (saved === undefined) return null;
  if (saved?.kind === "addon") {
    return (
      <Section title="Storage">
        <p className="text-sm leading-snug">
          Your devices synced through the addon {saved.name}. Addons can no longer hold sync files,
          so sync has stopped. Everything is on this device, and nothing in the old storage was
          deleted. Choose a new place to go on, on each of your devices.
        </p>
        <StorageForm saved={null} onDone={() => void reload()} />
      </Section>
    );
  }
  return (
    <Section title="Storage">
      {saved && (
        <p className="text-sm break-words">
          {STORAGE_NAMES[saved.kind]}
          <span className="block text-muted">
            {saved.kind === "drive"
              ? (saved.account ?? "Hidden app folder")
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
      variant={isEditing || data.active ? "card" : "plain"}
      help="Passes encrypted changes between open devices so replies arrive quickly. It is never needed: everything also goes through your storage. The address is saved inside new sync codes; without one, devices sync through storage alone."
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
  const { devices } = useSync();
  const isLast = devices.every((device) => device.isRemoved);
  const { attempt, toast } = useFeedback();
  const turnOff = async () => {
    setIsBusy(true);
    const done = await attempt(() => ask("sync.leave", { deleteCopy: deleteCopy && isLast }));
    setIsBusy(false);
    if (!done) return;
    setIsAsking(false);
    toast("Sync is off on this device");
    await refreshSync();
  };
  return (
    <Section variant="plain">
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
        {isLast && (
          <Toggle
            label="Also delete the copy in storage"
            help="No other device of yours uses it."
            checked={deleteCopy}
            onChange={setDeleteCopy}
          />
        )}
      </Sheet>
    </Section>
  );
}
