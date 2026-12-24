import { type FormEvent, useState } from "react";
import { deviceKind, useDeviceName } from "../../lib/device";
import { ask, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { normalizePassphrase } from "../../lib/passphrase";
import { CAN_REPORT, refreshSync, useSync } from "../../lib/sync";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import {
  ChoosePassword,
  EnterPassword,
  type NewPassword,
  NO_PASSWORD,
  readPassword,
} from "./PassphraseFields";
import {
  Actions,
  ActivityLine,
  Problem,
  ProgressBar,
  Spinner,
  Step,
  StepHeader,
  Steps,
} from "./parts";
import { ReportToggle } from "./ReportToggle";
import { StorageForm } from "./StorageForm";

type Stage =
  | { name: "storage" }
  | { name: "choose" }
  | { name: "started"; isLocked: boolean }
  | { name: "joined" };

/** From nothing to syncing: the storage, then a new sync or the one already in it. */
export function SyncSetup({
  onDone,
  onJoined,
  onCancel,
  isJoining = false,
}: {
  onDone: () => void;
  /** Instead of `onDone` when this device joined a sync that was already there. */
  onJoined?: () => void;
  /** Leaves the setup before anything is joined or started. */
  onCancel?: () => void;
  /** A join is already under way, as after the page was reloaded. */
  isJoining?: boolean;
}) {
  const [step, setStep] = useState<Stage>(isJoining ? { name: "joined" } : { name: "storage" });
  const { data: saved } = useQuery("sync.storage", undefined);
  if (saved === undefined) return <Loading />;
  if (step.name === "storage") {
    return (
      <div className="flex flex-col gap-5">
        <StepHeader title="Where should your stories be kept?">
          Use the same storage account on each of your devices. They find each other there.
        </StepHeader>
        <StorageForm
          saved={saved?.kind === "addon" ? null : saved}
          onDone={() => setStep({ name: "choose" })}
        />
        {onCancel && (
          <Actions>
            <Button look="quiet" onClick={onCancel}>
              Cancel
            </Button>
          </Actions>
        )}
      </div>
    );
  }
  if (step.name === "started") {
    return <Started isLocked={step.isLocked} onDone={onDone} />;
  }
  if (step.name === "joined")
    return <Joining onDone={onJoined ?? onDone} onLeft={() => setStep({ name: "storage" })} />;
  return (
    <Choose
      onBack={() => setStep({ name: "storage" })}
      onStarted={(isLocked) => setStep({ name: "started", isLocked })}
      onJoined={() => setStep({ name: "joined" })}
    />
  );
}

/** Looks in the storage, then asks to join what is there or to start a new sync. */
function Choose({
  onBack,
  onStarted,
  onJoined,
}: {
  onBack: () => void;
  onStarted: (isLocked: boolean) => void;
  onJoined: () => void;
}) {
  const { data, error, reload } = useQuery("sync.probe", undefined);
  if (error) {
    const { title, help } = describeError(error);
    return (
      <div className="flex flex-col gap-4">
        <StepHeader title="Couldn't look in your storage" />
        <Problem error={`${title}. ${help}`} />
        <Actions>
          <Button look="primary" onClick={() => void reload()}>
            Try again
          </Button>
          <Button look="quiet" onClick={onBack}>
            Use a different storage
          </Button>
        </Actions>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex items-center gap-3 py-2 text-sm">
        <Spinner label="Looking in your storage" />
        <span>Looking in your storage…</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {data.found ? (
        <JoinForm
          location={data.location}
          isLocked={data.isLocked}
          onBack={onBack}
          onJoined={onJoined}
          onFailed={() => void reload()}
        />
      ) : (
        <StartForm location={data.location} onBack={onBack} onStarted={onStarted} />
      )}
    </div>
  );
}

function useSubmit(
  run: () => Promise<void>,
  wrongPassword = "That password isn't right. Check it and try again.",
) {
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setIsBusy(true);
    try {
      await run();
    } catch (failed) {
      if ((failed as { code?: string }).code === "WRONG_PASSPHRASE") {
        setError(wrongPassword);
      } else {
        const { title, help } = describeError(failed);
        setError(`${title}. ${help}`);
      }
    } finally {
      setIsBusy(false);
    }
  };
  return { error, setError, isBusy, submit };
}

function Working({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px] leading-snug text-muted">
      <Spinner label="Working" />
      <span role="status">{children}</span>
    </div>
  );
}

function DeviceName({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <Field label="Name of this device" help="So you can tell your devices apart.">
      {(id) => (
        <TextInput
          id={id}
          value={value}
          required
          maxLength={60}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

function JoinForm({
  location,
  isLocked,
  onBack,
  onJoined,
  onFailed,
}: {
  location: string;
  isLocked: boolean;
  onBack: () => void;
  onJoined: () => void;
  /** Looks in the storage again: another device may have added a password or taken it off. */
  onFailed: () => void;
}) {
  const [name, setName] = useDeviceName();
  const [password, setPassword] = useState("");
  const { status } = useSync();
  const { error, isBusy, submit } = useSubmit(
    async () => {
      try {
        await ask("sync.join", {
          name: name.trim(),
          passphrase: isLocked ? normalizePassphrase(password) : null,
          kind: deviceKind(),
          isInBackground: true,
        });
      } catch (failed) {
        onFailed();
        throw failed;
      }
      await refreshSync();
      onJoined();
    },
    isLocked ? undefined : "This sync has a password now. Enter it to join.",
  );
  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      <StepHeader title="Found your sync">
        {location} already holds your stories.
        {isLocked && " Enter the sync password you chose on your other device."}
      </StepHeader>
      <div className="flex flex-col gap-4">
        {isLocked && <EnterPassword value={password} onChange={setPassword} />}
        <DeviceName value={name} onChange={setName} />
        {CAN_REPORT && <ReportToggle />}
      </div>
      {status.state === "off" && (
        <p className="text-[13px] leading-snug text-muted">
          Stories already on this device are kept, and a safety copy is made first.
        </p>
      )}
      <Problem error={error} />
      {isBusy && <Working>Connecting. This takes a few seconds.</Working>}
      <Actions>
        <Button look="primary" type="submit" isBusy={isBusy}>
          {isBusy ? "Joining…" : "Join"}
        </Button>
        <Button look="quiet" disabled={isBusy} onClick={onBack}>
          Use a different storage
        </Button>
      </Actions>
    </form>
  );
}

function StartForm({
  location,
  onBack,
  onStarted,
}: {
  location: string;
  onBack: () => void;
  onStarted: (isLocked: boolean) => void;
}) {
  const [name, setName] = useDeviceName();
  const [isLocked, setIsLocked] = useState(false);
  const [chosen, setChosen] = useState<NewPassword>(NO_PASSWORD);
  const { error, setError, isBusy, submit } = useSubmit(async () => {
    const read = isLocked ? readPassword(chosen) : { password: null };
    if ("error" in read) return setError(read.error);
    await ask("sync.setUp", {
      name: name.trim(),
      passphrase: read.password,
      kind: deviceKind(),
      isInBackground: true,
    });
    await refreshSync();
    onStarted(isLocked);
  });
  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      <StepHeader title="Start syncing">
        Nothing is synced in {location} yet. If you expected your stories to be there, go back and
        sign in to the account you use on your other device.
      </StepHeader>
      <div className="flex flex-col gap-4">
        <DeviceName value={name} onChange={setName} />
        <Toggle
          label="Add a password so only you can read your copy"
          help={
            isLocked
              ? "Your stories are locked before they leave this device, and only this password opens them."
              : "Without one, your other devices join by signing in to this storage. Anyone else who gets into it, the company that runs it included, could read your stories."
          }
          checked={isLocked}
          onChange={setIsLocked}
        />
        {isLocked && <ChoosePassword value={chosen} onChange={setChosen} />}
        {CAN_REPORT && <ReportToggle />}
      </div>
      <Problem error={error} />
      {isBusy && <Working>Setting up. This takes a few seconds.</Working>}
      <Actions>
        <Button look="primary" type="submit" isBusy={isBusy}>
          {isBusy ? "Setting up…" : "Start syncing"}
        </Button>
        <Button look="quiet" disabled={isBusy} onClick={onBack}>
          Use a different storage
        </Button>
      </Actions>
    </form>
  );
}

/** The first device, while everything is saved to storage. */
function Started({ isLocked, onDone }: { isLocked: boolean; onDone: () => void }) {
  const { status } = useSync();
  const isSaved = status.savedAt !== null && !status.isWaiting && !status.activity;
  const isProblem = status.state === "problem" || status.state === "paused";
  return (
    <div className="flex flex-col gap-5">
      <StepHeader title="Sync is on">
        From now on, every change is saved a few seconds after you make it.
      </StepHeader>
      <Steps>
        <Step state="done" title="Sync is set up" />
        <Step
          state={isSaved ? "done" : isProblem ? "waiting" : "active"}
          title={
            isSaved ? "Everything is saved to your storage" : "Saving everything to your storage"
          }
        >
          {!isSaved && !isProblem && (
            <>
              <ActivityLine activity={status.activity} />
              {!status.activity && <ProgressBar label="Saving to your storage" />}
              <p className="text-[13px] leading-snug text-muted">
                A long history takes a while. You can carry on while this finishes.
              </p>
            </>
          )}
          {isProblem && (
            <Problem error="Saving ran into a problem. Open Settings, Sync for details." />
          )}
        </Step>
      </Steps>
      <p className="text-[13px] leading-snug text-muted">
        To add a device, open Set up sync there and sign in to the same storage.
        {isLocked && " It asks for your sync password once."} It doesn't need this device to be on.
      </p>
      <Actions>
        <Button look="primary" onClick={onDone}>
          Done
        </Button>
      </Actions>
    </div>
  );
}

/** A new device: stories first, then pictures, which nobody has to wait for. */
function Joining({ onDone, onLeft }: { onDone: () => void; onLeft: () => void }) {
  const { status } = useSync();
  const { attempt } = useFeedback();
  const [isLeaving, setIsLeaving] = useState(false);
  const { activity } = status;
  const isProblem = status.state === "problem" || status.state === "paused";
  const isLocked = status.state === "waiting";
  const isConnected = status.state === "ready" || status.state === "loading";
  const hasStories = isConnected && !status.isFirstRound;
  const isDone = hasStories && status.state === "ready" && !activity;
  const isEarly = status.isFirstRound === true && !isProblem && !activity;
  const leave = async () => {
    setIsLeaving(true);
    await attempt(async () => {
      await ask("sync.leave", { deleteCopy: false });
      await refreshSync();
      onLeft();
    });
    setIsLeaving(false);
  };
  return (
    <div className="flex flex-col gap-5">
      <StepHeader title={hasStories ? "Your stories are here" : "Joining your sync"}>
        {isDone
          ? "Everything is on this device."
          : hasStories
            ? "You can start now. Pictures keep arriving while you read."
            : "This only takes a moment on a fast connection."}
      </StepHeader>
      <Steps>
        <Step state="done" title="Connected to your storage" />
        <Step
          state={hasStories ? "done" : isProblem || isLocked ? "waiting" : "active"}
          title="Stories and cards"
        >
          {!hasStories && !isProblem && activity && <ActivityLine activity={activity} />}
          {isEarly && (
            <p className="text-[13px] leading-snug text-muted">
              Your other device is still saving its stories. They show up here once it has. Keep The
              LazyInn open there until then.
            </p>
          )}
        </Step>
        <Step state={isDone ? "done" : hasStories ? "active" : "waiting"} title="Pictures">
          {hasStories && !isDone && activity && <ActivityLine activity={activity} />}
        </Step>
      </Steps>
      <Problem
        error={
          isProblem
            ? "Sync ran into a problem. Open Settings, Sync for details."
            : isLocked
              ? "Unlock your saved keys to carry on."
              : undefined
        }
      />
      <Actions>
        {hasStories ? (
          <Button look="primary" onClick={onDone}>
            {isDone ? "Done" : "Start reading"}
          </Button>
        ) : (
          <Button look="quiet" isBusy={isLeaving} onClick={() => void leave()}>
            Cancel and leave sync
          </Button>
        )}
      </Actions>
    </div>
  );
}
