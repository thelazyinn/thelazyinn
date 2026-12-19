import { Check, Copy } from "lucide-react";
import { ask, useQuery } from "../../lib/engine";
import { generatePassphrase, normalizePassphrase } from "../../lib/passphrase";
import { Button, cx, Field, TextInput } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";

/** The same least length the engine asks for. */
export const MIN_PASSPHRASE = 10;

const INPUT = {
  autoCapitalize: "none",
  autoCorrect: "off",
  autoComplete: "off",
  spellCheck: false,
} as const;

export type PassphraseChoice = {
  mode: "suggested" | "own" | "lock";
  suggested: string;
  own: string;
  again: string;
  lock: string;
  /** The suggested passphrase was copied or written down, so it can be used. */
  isSaved: boolean;
};

export const newChoice = (): PassphraseChoice => ({
  mode: "suggested",
  suggested: generatePassphrase(),
  own: "",
  again: "",
  lock: "",
  isSaved: false,
});

/** Whether the choice may go ahead. A suggested passphrase can't be seen again, so it is saved first. */
export const canUse = (choice: PassphraseChoice) => choice.mode !== "suggested" || choice.isSaved;

/** The passphrase the person chose, or what is wrong with it. */
export async function resolveChoice(
  choice: PassphraseChoice,
): Promise<{ passphrase: string } | { error: string }> {
  if (choice.mode === "suggested") {
    if (!choice.isSaved) return { error: "Copy your passphrase first. It can't be shown again." };
    return { passphrase: choice.suggested };
  }
  if (choice.mode === "own") {
    if (choice.own.trim().length < MIN_PASSPHRASE) {
      return { error: `Use at least ${MIN_PASSPHRASE} characters.` };
    }
    if (choice.own !== choice.again) return { error: "The two passphrases don't match." };
    return { passphrase: normalizePassphrase(choice.own) };
  }
  if (!(await ask("keys.verifyPassphrase", { passphrase: choice.lock }))) {
    return { error: "That isn't your device lock passphrase." };
  }
  if (choice.lock.trim().length < MIN_PASSPHRASE) {
    return {
      error: `Your device lock passphrase has fewer than ${MIN_PASSPHRASE} characters, which is short for sync. Choose another one here.`,
    };
  }
  return { passphrase: normalizePassphrase(choice.lock) };
}

/** Words that read as separate words, with the dashes kept for copying. */
export function PassphraseWords({ value }: { value: string }) {
  return (
    <ul
      aria-label="Your passphrase"
      className="flex flex-wrap gap-x-2 gap-y-1.5 rounded-xl border border-hairline bg-bg p-3 font-mono text-base select-all"
    >
      {value.split("-").map((word, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a word can appear twice and the list never reorders
        <li key={at} className="rounded-md bg-card px-2 py-0.5">
          {word}
        </li>
      ))}
    </ul>
  );
}

/** Picks a new sync passphrase: a suggested one, one of their own, or the one that locks keys. */
export function ChoosePassphrase({
  choice,
  onChange,
}: {
  choice: PassphraseChoice;
  onChange: (next: PassphraseChoice) => void;
}) {
  const { data: lock } = useQuery("keys.status", undefined);
  const { attempt, toast } = useFeedback();
  const hasLock = lock !== undefined && lock !== "no-passphrase";
  const set = (more: Partial<PassphraseChoice>) => onChange({ ...choice, ...more });

  const copy = () =>
    void attempt(async () => {
      await navigator.clipboard.writeText(choice.suggested);
      set({ isSaved: true });
      toast("Passphrase copied");
    });

  return (
    <div className="flex flex-col gap-3">
      {choice.mode === "suggested" && (
        <div className="flex flex-col gap-3">
          <span className="text-[13px] font-medium">Your sync passphrase</span>
          <PassphraseWords value={choice.suggested} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="button" onClick={copy}>
              {choice.isSaved ? <Check aria-hidden /> : <Copy aria-hidden />}
              {choice.isSaved ? "Copied" : "Copy"}
            </Button>
            <Button
              size="sm"
              look="quiet"
              type="button"
              onClick={() => set({ suggested: generatePassphrase(), isSaved: false })}
            >
              Another one
            </Button>
            {!choice.isSaved && (
              <Button size="sm" look="quiet" type="button" onClick={() => set({ isSaved: true })}>
                I've written it down
              </Button>
            )}
          </div>
          <p
            role={choice.isSaved ? "status" : "alert"}
            className={cx(
              "rounded-xl border p-3 text-[13px] leading-snug",
              choice.isSaved
                ? "border-hairline bg-bg text-muted"
                : "border-danger/40 bg-danger/10 text-danger",
            )}
          >
            {choice.isSaved
              ? "Keep it somewhere safe. You type it once on each new device."
              : "Copy this now, or write it down. It is shown only once and nobody can recover it, us included. Without it you can't add another device."}
          </p>
        </div>
      )}
      {choice.mode === "own" && (
        <>
          <Field label="Your sync passphrase">
            {(id) => (
              <TextInput
                id={id}
                type="password"
                value={choice.own}
                onChange={(event) => set({ own: event.target.value })}
                {...INPUT}
              />
            )}
          </Field>
          <Field label="Again">
            {(id) => (
              <TextInput
                id={id}
                type="password"
                value={choice.again}
                onChange={(event) => set({ again: event.target.value })}
                {...INPUT}
              />
            )}
          </Field>
        </>
      )}
      {choice.mode === "lock" && (
        <Field label="Your device lock passphrase">
          {(id) => (
            <TextInput
              id={id}
              type="password"
              value={choice.lock}
              onChange={(event) => set({ lock: event.target.value })}
              {...INPUT}
            />
          )}
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        {choice.mode !== "suggested" && (
          <Button size="sm" look="quiet" type="button" onClick={() => set({ mode: "suggested" })}>
            Use the suggested one
          </Button>
        )}
        {choice.mode !== "own" && (
          <Button size="sm" look="quiet" type="button" onClick={() => set({ mode: "own" })}>
            Choose my own
          </Button>
        )}
        {hasLock && choice.mode !== "lock" && (
          <Button size="sm" look="quiet" type="button" onClick={() => set({ mode: "lock" })}>
            Use my device lock passphrase
          </Button>
        )}
      </div>
      <p className="text-[13px] leading-snug text-muted">
        Anyone with this passphrase and your storage can read your stories. Nobody can recover it,
        us included, but any device that already syncs can set a new one.
      </p>
    </div>
  );
}

/** Asks for the passphrase that was chosen on the first device. */
export function EnterPassphrase({
  value,
  onChange,
  help,
  label = "Sync passphrase",
}: {
  value: string;
  onChange: (next: string) => void;
  help?: string;
  label?: string;
}) {
  return (
    <Field label={label} help={help}>
      {(id) => (
        <TextInput
          id={id}
          type="password"
          value={value}
          required
          onChange={(event) => onChange(event.target.value)}
          {...INPUT}
        />
      )}
    </Field>
  );
}
