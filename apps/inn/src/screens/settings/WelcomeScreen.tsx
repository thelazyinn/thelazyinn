import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { swap } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { SHOW_SYNC, useSync } from "../../lib/sync";
import { BrandLockup } from "../../ui/brand";
import { Button, cx, Field, TextInput } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { SyncSetup } from "../sync/SyncSetup";
import { ConnectionForm } from "./ConnectionForm";
import { ModelPicker } from "./ModelPicker";
import { STARTERS } from "./starters";
import { STEPS, stepFor } from "./welcome";

const SKIP_KEY = "inn.skippedConnect";
const readSkip = (): boolean => {
  try {
    return localStorage.getItem(SKIP_KEY) === "yes";
  } catch {
    return false;
  }
};

/** Two calm steps. Each one is saved, so closing the app and coming back continues in place. */
export function WelcomeScreen() {
  const settings = useSettings();
  const [skipped, setSkipped] = useState(readSkip);
  const [isJoining, setIsJoining] = useState(false);
  const { status, isLoaded } = useSync();
  // A sync set up here before the app was closed carries on here, not behind the first step.
  const [isDismissed, setIsDismissed] = useState(false);
  const isResuming = SHOW_SYNC && isLoaded && status.state !== "off" && !isDismissed;
  if (!settings) return <Loading />;
  if (SHOW_SYNC && (isJoining || isResuming)) {
    return (
      <JoinPage
        isResuming={isResuming}
        onCancel={() => {
          setIsJoining(false);
          setIsDismissed(true);
        }}
      />
    );
  }
  const step = stepFor({
    hasModel: settings.mainModel !== null,
    skippedConnect: skipped,
  });
  const stepIndex = STEPS.indexOf(step);
  const skip = () => {
    try {
      localStorage.setItem(SKIP_KEY, "yes");
    } catch {
      // Without storage the choice only lasts until this page closes.
    }
    setSkipped(true);
  };
  return (
    <main className="relative flex h-dvh flex-col items-center overflow-y-auto bg-bg px-4 py-10 pt-[max(2.5rem,var(--inn-safe-top))]">
      <div className="inn-drag fixed inset-x-0 top-0 z-10 h-11" aria-hidden />
      <div className="my-auto flex w-full max-w-md flex-col gap-6">
        <header className="flex flex-col items-center gap-3 text-center">
          <BrandLockup iconSize={34} wordmarkClass="h-5" />
          <div
            role="img"
            className="flex items-center gap-1.5"
            aria-label={`Step ${stepIndex + 1} of ${STEPS.length}`}
          >
            {STEPS.map((id, index) => (
              <span
                key={id}
                className={cx(
                  "h-1.5 rounded-full transition-[width,background-color] duration-200",
                  index === stepIndex
                    ? "w-6 bg-primary"
                    : index < stepIndex
                      ? "w-2 bg-primary/50"
                      : "w-2 bg-line",
                )}
              />
            ))}
          </div>
        </header>
        {step === "connect" && <Connect onSkip={skip} />}
        {step === "starter" && <Starter />}
        {SHOW_SYNC && status.state === "off" && (
          <Button look="quiet" size="sm" className="self-center" onClick={() => setIsJoining(true)}>
            Already using The LazyInn on another device?
          </Button>
        )}
      </div>
    </main>
  );
}

/** For someone who has the app on another device already. A page of its own, so it can't be closed halfway. */
function JoinPage({ isResuming, onCancel }: { isResuming: boolean; onCancel: () => void }) {
  const { attempt } = useFeedback();
  // What arrives from the other device is the setup, so this one has nothing left to do.
  const joined = () => void attempt(() => saveSettings({ finishedSetup: true }));
  return (
    <main className="relative flex h-dvh flex-col items-center overflow-y-auto bg-bg px-4 py-10 pt-[max(2.5rem,var(--inn-safe-top))]">
      <div className="inn-drag fixed inset-x-0 top-0 z-10 h-11" aria-hidden />
      <div className="my-auto flex w-full max-w-md flex-col gap-6">
        <header className="flex flex-col items-center gap-3 text-center">
          <BrandLockup iconSize={34} wordmarkClass="h-5" />
          <h1 className="text-display/[1.15] font-semibold tracking-tight">
            Sync with your other device
          </h1>
        </header>
        <div className="rounded-panel border border-hairline bg-card p-3.5 shadow-[var(--shadow-card)]">
          <SyncSetup
            isJoining={isResuming}
            onDone={onCancel}
            onJoined={joined}
            onCancel={onCancel}
          />
        </div>
      </div>
    </main>
  );
}

function Connect({ onSkip }: { onSkip: () => void }) {
  const { attempt } = useFeedback();
  const { data: connections } = useQuery("connections.list", undefined, ["connections"]);
  const [isAdding, setIsAdding] = useState<boolean>();
  if (!connections) return <Loading />;
  if (isAdding === undefined) setIsAdding(connections.length === 0);
  return (
    <>
      <div className="text-center">
        <h1 className="text-display/[1.15] font-semibold tracking-tight">Connect an AI</h1>
        <p className="mt-2 text-sm text-muted text-pretty">
          Pick an AI service you use, paste your key, and we'll test it locally.
        </p>
      </div>
      <div className="rounded-panel border border-hairline bg-card p-3.5 shadow-[var(--shadow-card)]">
        {isAdding ? (
          <ConnectionForm
            onDone={() => setIsAdding(false)}
            onCancel={connections.length > 0 ? () => setIsAdding(false) : undefined}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <Field
              label="Choose a model"
              help={`Connected: ${connections.map((row) => row.name).join(", ")}`}
            >
              {(id) => (
                <ModelPicker
                  id={id}
                  value={null}
                  emptyLabel="Choose a model"
                  onChange={(value) => {
                    if (value) void attempt(() => saveSettings({ mainModel: value }));
                  }}
                />
              )}
            </Field>
            <Button size="sm" onClick={() => setIsAdding(true)}>
              Connect another service
            </Button>
          </div>
        )}
      </div>
      <Button look="quiet" size="sm" onClick={onSkip}>
        I'll do this later
      </Button>
    </>
  );
}

type Made = { personaId?: string; characterId?: string; chatId?: string };

function Starter() {
  const { attempt } = useFeedback();
  const [chosen, setChosen] = useState<string>(STARTERS[0]?.key ?? "");
  const [name, setName] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const made = useRef<Made>({});

  const finish = async (withStory: boolean) => {
    setIsBusy(true);
    const starter = STARTERS.find((row) => row.key === chosen);
    const done = await attempt(async () => {
      const have = made.current;
      if (withStory && starter) {
        if (name.trim() && !have.personaId) {
          have.personaId = (await ask("personas.save", { name, description: "" })).id;
        }
        if (!have.characterId) {
          let avatar: Blob | undefined;
          try {
            const response = await fetch(starter.avatarUrl);
            if (response.ok) avatar = await response.blob();
          } catch {
            // Proceed without starter portrait if asset fetch is unavailable in tests.
          }
          have.characterId = (
            await ask("characters.save", {
              ...starter.character,
              isOptimized: true,
              ...(avatar && { avatar }),
            })
          ).id;
        }
        if (!have.chatId) {
          have.chatId = (
            await ask("chats.create", {
              characterIds: [have.characterId],
              personaId: have.personaId ?? null,
            })
          ).id;
        }
      }
      await saveSettings({
        finishedSetup: true,
        ...(have.personaId && { defaultPersonaId: have.personaId }),
      });
      if (have.chatId) swap("story", have.chatId);
    });
    if (!done) setIsBusy(false);
  };

  return (
    <>
      <div className="text-center">
        <h1 className="text-display/[1.15] font-semibold tracking-tight">Meet someone</h1>
        <p className="mt-2 text-sm text-muted text-pretty">
          Pick a companion to start with. You can edit them or bring your own cards anytime.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Starter character</legend>
        {STARTERS.map(({ key, character, tagline, avatarUrl }) => {
          const isSelected = chosen === key;
          return (
            <label
              key={key}
              className={cx(
                "flex cursor-pointer items-center gap-3 rounded-card border bg-card p-2 pr-3 transition-[border-color,background-color] duration-150 has-focus-visible:outline-2 has-focus-visible:outline-primary",
                isSelected
                  ? "border-primary bg-primary/8 ring-1 ring-primary"
                  : "border-hairline hover:border-line",
              )}
            >
              <input
                type="radio"
                name="starter"
                value={key}
                checked={isSelected}
                onChange={() => setChosen(key)}
                className="sr-only"
              />
              <span className="relative flex aspect-2/3 w-11 shrink-0 items-center justify-center overflow-hidden rounded-part border border-hairline bg-accent shadow-[var(--shadow-card)]">
                <img src={avatarUrl} alt="" className="size-full object-cover object-top" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-text">{character.name}</span>
                <span className="mt-0.5 block text-xs text-muted">{tagline}</span>
              </span>
              <span
                className={cx(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-on-primary"
                    : "border-line bg-transparent",
                )}
              >
                {isSelected && <Check className="size-3" aria-hidden />}
              </span>
            </label>
          );
        })}
      </fieldset>
      <Field label="What should they call you?" help="Optional. You can change it in the Library.">
        {(id) => (
          <TextInput
            id={id}
            value={name}
            placeholder="Your name or persona…"
            maxLength={60}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Button look="primary" size="lg" isBusy={isBusy} onClick={() => void finish(true)}>
        Start the story
      </Button>
      <Button look="quiet" size="sm" disabled={isBusy} onClick={() => void finish(false)}>
        Skip, I'll look around first
      </Button>
    </>
  );
}
