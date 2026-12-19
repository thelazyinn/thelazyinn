import { Check, Copy } from "lucide-react";
import { type FormEvent, useState } from "react";
import { deviceKind, useDeviceName } from "../../lib/device";
import { ask, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { normalizePassphrase } from "../../lib/passphrase";
import { refreshSync, useSync } from "../../lib/sync";
import { Button, Field, TextInput } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { fillWords } from "./fillWords";
import {
  ChoosePassphrase,
  canUse,
  EnterPassphrase,
  newChoice,
  type PassphraseChoice,
  PassphraseWords,
  resolveChoice,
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
  useTimeNote,
} from "./parts";
import { StorageForm } from "./StorageForm";

type Stage =
  | { name: "storage" }
  | { name: "choose" }
  | { name: "started"; passphrase: string; isSuggested: boolean }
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
        <StorageForm saved={saved} onDone={() => setStep({ name: "choose" })} />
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
    return <Started passphrase={step.passphrase} isSuggested={step.isSuggested} onDone={onDone} />;
  }
  if (step.name === "joined")
    return <Joining onDone={onJoined ?? onDone} onLeft={() => setStep({ name: "storage" })} />;
  return (
    <Choose
      onBack={() => setStep({ name: "storage" })}
      onStarted={(passphrase, isSuggested) => setStep({ name: "started", passphrase, isSuggested })}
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
  onStarted: (passphrase: string, isSuggested: boolean) => void;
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
        <JoinForm location={data.location} onBack={onBack} onJoined={onJoined} />
      ) : (
        <StartForm location={data.location} onBack={onBack} onStarted={onStarted} />
      )}
    </div>
  );
}

function useSubmit(run: () => Promise<void>) {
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
        setError("That passphrase isn't right. Check it and try again.");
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
  onBack,
  onJoined,
}: {
  location: string;
  onBack: () => void;
  onJoined: () => void;
}) {
  const [name, setName] = useDeviceName();
  const [passphrase, setPassphrase] = useState("");
  const { status } = useSync();
  const { error, isBusy, submit } = useSubmit(async () => {
    await ask("sync.join", {
      name: name.trim(),
      passphrase: normalizePassphrase(passphrase),
      kind: deviceKind(),
      isInBackground: true,
    });
    await refreshSync();
    onJoined();
  });
  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      <StepHeader title="Found your sync">
        {location} already holds your stories. Enter the passphrase from your other device to join
        it.
      </StepHeader>
      <div className="flex flex-col gap-4">
        <EnterPassphrase value={passphrase} onChange={setPassphrase} />
        <DeviceName value={name} onChange={setName} />
      </div>
      {status.state === "off" && (
        <p className="text-[13px] leading-snug text-muted">
          Stories already on this device are kept, and a safety copy is made first.
        </p>
      )}
      <Problem error={error} />
      {isBusy && (
        <Working>Checking your passphrase and connecting. This takes a few seconds.</Working>
      )}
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
  onStarted: (passphrase: string, isSuggested: boolean) => void;
}) {
  const [name, setName] = useDeviceName();
  const [choice, setChoice] = useState<PassphraseChoice>(newChoice);
  const { error, setError, isBusy, submit } = useSubmit(async () => {
    const resolved = await resolveChoice(choice);
    if ("error" in resolved) return setError(resolved.error);
    await ask("sync.setUp", {
      name: name.trim(),
      passphrase: resolved.passphrase,
      kind: deviceKind(),
      isInBackground: true,
    });
    await refreshSync();
    onStarted(resolved.passphrase, choice.mode === "suggested");
  });
  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      <StepHeader title="Start syncing">
        Nothing is synced in {location} yet. If you expected your stories to be there, go back and
        sign in to the account you use on your other device.
      </StepHeader>
      <div className="flex flex-col gap-4">
        <ChoosePassphrase choice={choice} onChange={setChoice} />
        <DeviceName value={name} onChange={setName} />
      </div>
      <Problem error={error} />
      {isBusy && (
        <Working>Locking your passphrase and setting up. This takes a few seconds.</Working>
      )}
      <Actions>
        <Button look="primary" type="submit" isBusy={isBusy} disabled={!canUse(choice)}>
          {isBusy ? "Setting up…" : "Start syncing"}
        </Button>
        <Button look="quiet" disabled={isBusy} onClick={onBack}>
          Use a different storage
        </Button>
      </Actions>
    </form>
  );
}

/** The first device: the passphrase, once, while everything is saved to storage. */
function Started({
  passphrase,
  isSuggested,
  onDone,
}: {
  passphrase: string;
  isSuggested: boolean;
  onDone: () => void;
}) {
  const { attempt, toast } = useFeedback();
  const { status } = useSync();
  const [isCopied, setIsCopied] = useState(false);
  const isSaved = status.savedAt !== null && !status.activity;
  const isProblem = status.state === "problem" || status.state === "paused";
  const copy = () =>
    void attempt(async () => {
      await navigator.clipboard.writeText(passphrase);
      setIsCopied(true);
      toast("Passphrase copied");
    });
  return (
    <div className="flex flex-col gap-5">
      <StepHeader title="Sync is on">
        Your stories are encrypted here before they leave this device.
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
      {isSuggested && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Your sync passphrase</span>
          <PassphraseWords value={passphrase} />
          <Button size="sm" className="self-start" onClick={copy}>
            {isCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
            Copy the passphrase
          </Button>
        </div>
      )}
      <p className="text-[13px] leading-snug text-muted">
        Keep your passphrase somewhere safe. To add a device, open Set up sync there, sign in to the
        same storage and enter it. Then allow it here: keep Settings, Sync open and it shows up at
        once.
      </p>
      <Actions>
        <Button look="primary" onClick={onDone}>
          Done
        </Button>
      </Actions>
    </div>
  );
}

/** A new device: what is happening between joining and having everything. */
function Joining({ onDone, onLeft }: { onDone: () => void; onLeft: () => void }) {
  const { status } = useSync();
  const { attempt } = useFeedback();
  const [isLeaving, setIsLeaving] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const { fill } = status;
  const fillNote = useTimeNote(fill?.isFiles ? "files" : "items", fill?.done, fill?.total);
  const isDone = !fill && status.state === "ready" && !status.activity && !status.isFirstRound;
  const isProblem = status.state === "problem" || status.state === "paused";
  const isAllowed =
    Boolean(fill && !fill.isWaiting) || isDone || (!fill && Boolean(status.activity));
  const leave = async () => {
    setIsLeaving(true);
    await attempt(async () => {
      await ask("sync.leave", { deleteCopy: false });
      await refreshSync();
      onLeft();
    });
    setIsLeaving(false);
  };
  const readStorage = async () => {
    setIsReading(true);
    await attempt(async () => {
      await ask("sync.fillFromStorage");
      await refreshSync();
    });
    setIsReading(false);
  };
  return (
    <div className="flex flex-col gap-5">
      <StepHeader title={isDone ? "You're in sync" : "Joining your sync"}>
        {isDone
          ? "Your stories and pictures are on this device."
          : "Keep this open until it finishes. It only takes a moment on a fast connection."}
      </StepHeader>
      <Steps>
        <Step state="done" title="Connected to your storage" />
        <Step state={isAllowed ? "done" : "active"} title="Your other device allows this one">
          {!isAllowed && (
            <p className="text-[13px] leading-snug text-muted">
              Open The LazyInn on your other device and tap Allow. It asks at once when Settings,
              Sync is open there.
            </p>
          )}
          {!isAllowed && fill?.isWaiting && (
            <Button
              look="quiet"
              size="sm"
              className="self-start"
              isBusy={isReading}
              onClick={() => void readStorage()}
            >
              My other device isn't available
            </Button>
          )}
        </Step>
        <Step
          state={isDone ? "done" : isAllowed ? "active" : "waiting"}
          title={isDone ? "Everything is here" : "Getting your stories and pictures"}
        >
          {isAllowed &&
            !isDone &&
            (fill ? (
              <>
                <p role="status" className="text-[13px] leading-snug text-muted">
                  {fillWords(fill)}
                  {fillNote && <span className="block">{fillNote}</span>}
                </p>
                <ProgressBar
                  value={fill.total > 0 ? fill.done / fill.total : undefined}
                  label="Getting your stories"
                />
              </>
            ) : status.activity ? (
              <ActivityLine activity={status.activity} />
            ) : (
              <ProgressBar label="Getting your stories" />
            ))}
        </Step>
      </Steps>
      <Problem
        error={isProblem ? "Sync ran into a problem. Open Settings, Sync for details." : undefined}
      />
      <Actions>
        {isDone ? (
          <Button look="primary" onClick={onDone}>
            Done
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
