import { Lock, LockOpen } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { normalizePassphrase } from "../../lib/passphrase";
import { isSyncOn } from "../../lib/sync";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";

/** The optional passphrase that locks saved keys. */
export function KeysCard() {
  const { data: status, reload } = useQuery("keys.status", undefined, ["connections"]);
  const { data: hasSyncPassword } = useQuery("sync.hasPassphrase", undefined, ["settings"]);
  const { attempt, confirm, toast } = useFeedback();
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [isSetting, setIsSetting] = useState(false);
  const [isSyncPassphrase, setIsSyncPassphrase] = useState(false);
  const [problem, setProblem] = useState<string>();

  if (!status) return <Loading />;

  const run = async (work: () => Promise<unknown>, done: string) => {
    if (await attempt(work)) {
      toast(done);
      setPassphrase("");
      setAgain("");
      setIsSetting(false);
      await reload();
    }
  };

  const unlock = (event: FormEvent) => {
    event.preventDefault();
    void run(() => ask("keys.unlock", { passphrase }), "Keys unlocked");
  };

  const set = async (event: FormEvent) => {
    event.preventDefault();
    if (passphrase.length < 6) return setProblem("Use at least 6 characters.");
    if (!isSyncPassphrase && passphrase !== again) {
      return setProblem("The two passphrases don't match.");
    }
    setProblem(undefined);
    if (isSyncPassphrase) {
      const checked: { isSame?: boolean } = {};
      const done = await attempt(async () => {
        checked.isSame = await ask("sync.checkPassphrase", {
          passphrase: normalizePassphrase(passphrase),
        });
      });
      if (!done) return;
      if (!checked.isSame) return setProblem("That isn't your sync password.");
    }
    void run(() => ask("keys.setPassphrase", { passphrase }), "Passphrase saved");
  };

  const forgot = async () => {
    const yes = await confirm({
      title: "Remove all saved keys?",
      text: "Without the passphrase the keys can't be opened. They are deleted and you will enter each one again. Your stories are not touched.",
      yes: "Remove keys",
      isDanger: true,
    });
    if (yes) await run(() => ask("keys.reset"), "Keys removed");
  };

  const removePassphrase = async () => {
    const yes = await confirm({
      title: "Remove the passphrase?",
      text: "Your keys stay saved but are no longer locked.",
      yes: "Remove passphrase",
    });
    if (yes) await run(() => ask("keys.setPassphrase", { passphrase: null }), "Passphrase removed");
  };

  const field = (label: string, value: string, change: (text: string) => void, error?: string) => (
    <Field label={label} error={error}>
      {(id) => (
        <TextInput
          id={id}
          type="password"
          autoComplete="off"
          value={value}
          onChange={(event) => change(event.target.value)}
        />
      )}
    </Field>
  );

  if (status === "locked") {
    return (
      <Section title="Your keys are locked">
        <form onSubmit={unlock} className="flex flex-col gap-3">
          {field("Passphrase", passphrase, setPassphrase)}
          <div className="flex flex-wrap justify-between gap-2">
            <Button look="danger" onClick={() => void forgot()}>
              I forgot it
            </Button>
            <Button type="submit" look="primary" disabled={!passphrase}>
              <LockOpen className="size-4" aria-hidden />
              Unlock
            </Button>
          </div>
        </form>
      </Section>
    );
  }

  return (
    <Section
      title="Lock your keys"
      variant={isSetting ? "card" : "plain"}
      help={
        status === "unlocked"
          ? "Your keys are locked with a passphrase. You enter it once each time you open the inn."
          : "An optional passphrase keeps your keys safe if someone else uses this device."
      }
    >
      {isSetting ? (
        <form onSubmit={(event) => void set(event)} className="flex flex-col gap-3">
          <p className="text-sm text-danger">
            If you forget the passphrase, nobody can get your keys back. You would enter them again.
          </p>
          {isSyncOn() && hasSyncPassword && (
            <Toggle
              label="Use my sync password"
              help="The same one that opens your sync on a new device."
              checked={isSyncPassphrase}
              onChange={setIsSyncPassphrase}
            />
          )}
          {field(
            isSyncPassphrase ? "Sync password" : "Passphrase",
            passphrase,
            setPassphrase,
            isSyncPassphrase ? problem : undefined,
          )}
          {!isSyncPassphrase && field("Passphrase again", again, setAgain, problem)}
          <div className="flex justify-end gap-2">
            <Button look="quiet" onClick={() => setIsSetting(false)}>
              Cancel
            </Button>
            <Button type="submit" look="primary">
              Save passphrase
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setIsSetting(true)}>
            <Lock className="size-4" aria-hidden />
            {status === "unlocked" ? "Change passphrase" : "Set a passphrase"}
          </Button>
          {status === "unlocked" && (
            <Button look="danger" onClick={() => void removePassphrase()}>
              Remove passphrase
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}
