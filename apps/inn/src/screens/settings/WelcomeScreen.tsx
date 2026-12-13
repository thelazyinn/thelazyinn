import { BookOpen } from "lucide-react";
import { useRef, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { swap } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, cx, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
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

/** Three calm steps. Each one is saved, so closing the app and coming back continues in place. */
export function WelcomeScreen() {
  const settings = useSettings();
  const [skipped, setSkipped] = useState(readSkip);
  if (!settings) return <Loading />;
  const step = stepFor({
    acceptedNotice: settings.acceptedNotice,
    hasModel: settings.mainModel !== null,
    skippedConnect: skipped,
  });
  const skip = () => {
    try {
      localStorage.setItem(SKIP_KEY, "yes");
    } catch {
      // Without storage the choice only lasts until this page closes.
    }
    setSkipped(true);
  };
  return (
    <main className="flex h-full flex-col items-center overflow-y-auto px-4 py-10 pt-[max(2.5rem,env(safe-area-inset-top))]">
      <div className="flex w-full max-w-lg flex-col gap-6">
        <header className="flex flex-col items-center gap-2 text-center">
          <BookOpen className="size-10 text-primary" aria-hidden />
          <p className="text-sm text-muted">
            Step {STEPS.indexOf(step) + 1} of {STEPS.length}
          </p>
        </header>
        {step === "notice" && <Notice />}
        {step === "connect" && <Connect onSkip={skip} />}
        {step === "starter" && <Starter />}
      </div>
    </main>
  );
}

function Notice() {
  const { attempt } = useFeedback();
  const [agreed, setAgreed] = useState(false);
  return (
    <>
      <div className="text-center">
        <h1 className="text-2xl font-semibold">Welcome to the Lazy Inn</h1>
        <p className="mt-2 text-muted">
          A quiet place to tell stories with AI characters. Everything stays on this device.
        </p>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-card p-4 text-sm">
        <h2 className="font-semibold">Before you come in</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>The inn is for people aged 18 and over.</li>
          <li>Sexual content involving minors is never allowed.</li>
          <li>Your own stories are private and your own responsibility.</li>
          <li>You bring your own AI service. The inn sends it only what it needs to write.</li>
        </ul>
        <Toggle label="I am 18 or older and I agree" checked={agreed} onChange={setAgreed} />
      </div>
      <Button
        look="primary"
        disabled={!agreed}
        onClick={() => void attempt(() => saveSettings({ acceptedNotice: true }))}
      >
        Continue
      </Button>
    </>
  );
}

function Connect({ onSkip }: { onSkip: () => void }) {
  const { attempt } = useFeedback();
  const { data: connections } = useQuery("connections.list", undefined, ["connections"]);
  // Stays on the form after saving until the test has worked, so a failed test can be read.
  const [isAdding, setIsAdding] = useState<boolean>();
  if (!connections) return <Loading />;
  if (isAdding === undefined) setIsAdding(connections.length === 0);
  return (
    <>
      <div className="text-center">
        <h1 className="text-2xl font-semibold">Connect an AI</h1>
        <p className="mt-2 text-muted">
          The characters are written by an AI service you have an account with. Pick one, paste your
          key, and we'll check that it works.
        </p>
      </div>
      <div className="rounded-2xl border border-line bg-card p-4">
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
            <Button onClick={() => setIsAdding(true)}>Connect another service</Button>
          </div>
        )}
      </div>
      <Button look="quiet" onClick={onSkip}>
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
          have.characterId = (await ask("characters.save", starter.character)).id;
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
        <h1 className="text-2xl font-semibold">Meet someone</h1>
        <p className="mt-2 text-muted">
          Pick a character to start with. You can change anything about them later, or make your
          own.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Starter character</legend>
        {STARTERS.map(({ key, character, tagline }) => (
          <label
            key={key}
            className={cx(
              "flex min-h-14 cursor-pointer flex-col rounded-2xl border-2 bg-card p-3 has-focus-visible:outline-2 has-focus-visible:outline-primary",
              chosen === key ? "border-primary" : "border-line",
            )}
          >
            <input
              type="radio"
              name="starter"
              value={key}
              checked={chosen === key}
              onChange={() => setChosen(key)}
              className="sr-only"
            />
            <span className="font-medium">{character.name}</span>
            <span className="text-sm text-muted">{tagline}</span>
          </label>
        ))}
      </fieldset>
      <Field label="What should they call you?" help="Optional. You can change it in the Library.">
        {(id) => (
          <TextInput
            id={id}
            value={name}
            maxLength={60}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Button look="primary" isBusy={isBusy} onClick={() => void finish(true)}>
        Start the story
      </Button>
      <Button look="quiet" disabled={isBusy} onClick={() => void finish(false)}>
        Skip, I'll look around first
      </Button>
    </>
  );
}
