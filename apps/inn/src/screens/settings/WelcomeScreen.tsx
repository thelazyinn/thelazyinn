import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { swap } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { BrandLockup } from "../../ui/brand";
import { Button, cx, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading, Portrait } from "../../ui/layout";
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
    <main className="flex h-dvh flex-col items-center overflow-y-auto bg-bg px-4 py-10 pt-[max(2.5rem,env(safe-area-inset-top))]">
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
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Step out of the rain</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-muted text-pretty">
          A quiet, local-first sanctuary for stories with AI characters. Everything stays on this
          device.
        </p>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-hairline bg-card p-4 text-[13.5px] shadow-[var(--shadow-card)]">
        <h2 className="text-xs font-semibold tracking-wider text-muted uppercase">
          Before you come in
        </h2>
        <ul className="list-disc space-y-1.5 pl-4 text-text/90">
          <li>The inn is for people aged 18 and over.</li>
          <li>Sexual content involving minors is never allowed.</li>
          <li>Your own stories are private and your own responsibility.</li>
          <li>You bring your own AI service. The inn sends it only what it needs to write.</li>
        </ul>
        <div className="border-t border-hairline pt-2.5">
          <Toggle label="I am 18 or older and I agree" checked={agreed} onChange={setAgreed} />
        </div>
      </div>
      <Button
        look="primary"
        size="lg"
        disabled={!agreed}
        onClick={() => void attempt(() => saveSettings({ acceptedNotice: true }))}
      >
        Enter the Inn
      </Button>
    </>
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
        <h1 className="text-2xl font-semibold tracking-tight">Connect an AI</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-muted text-pretty">
          Pick an AI service you use, paste your key, and we'll test it locally.
        </p>
      </div>
      <div className="rounded-2xl border border-hairline bg-card p-4 shadow-[var(--shadow-card)]">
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
        <h1 className="text-2xl font-semibold tracking-tight">Meet someone</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-muted text-pretty">
          Pick a companion to start with. You can edit them or bring your own cards anytime.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Starter character</legend>
        {STARTERS.map(({ key, character, tagline }) => {
          const isSelected = chosen === key;
          return (
            <label
              key={key}
              className={cx(
                "flex cursor-pointer items-center gap-3 rounded-2xl border bg-card p-3 transition-[border-color,background-color] duration-150 has-focus-visible:outline-2 has-focus-visible:outline-primary",
                isSelected ? "border-primary bg-primary/8" : "border-hairline hover:border-line",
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
              <Portrait
                name={character.name}
                className="w-9 rounded-lg"
                letterClassName="text-sm"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-text">{character.name}</span>
                <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">
                  {tagline}
                </span>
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
