import { type FormEvent, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { refreshSync, useSync } from "../../lib/sync";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { CodeBox } from "./CodeBox";
import { StorageForm } from "./StorageForm";

export type SetupWay = "new" | "join";

const DEVICE_NAMES = { electron: "My computer", capacitor: "My phone", web: "My browser" };

/** From nothing to syncing: the storage, then a new code or one from another device. */
export function SyncSetup({ way, onDone }: { way: SetupWay; onDone: () => void }) {
  const [step, setStep] = useState<"storage" | "name" | "code" | "done">("storage");
  const [isAdding, setIsAdding] = useState(false);
  const { data: saved } = useQuery("sync.storage", undefined);
  if (saved === undefined) return <Loading />;
  if (step === "storage") {
    return <StorageForm saved={saved} onDone={() => setStep("name")} />;
  }
  if (step === "code") {
    return (
      <div className="flex flex-col gap-4">
        <h3 className="text-sm font-semibold">Save your sync code</h3>
        <CodeBox />
        <Button look="primary" className="self-start" onClick={() => setStep("done")}>
          I saved it
        </Button>
      </div>
    );
  }
  if (step === "done") {
    return (
      <div className="flex flex-col gap-4">
        <h3 className="text-sm font-semibold">Sync is set up</h3>
        {isAdding && (
          <>
            <p className="text-[13px] leading-snug text-muted">
              On the other device, open Settings, Sync, choose "Join my other device", enter the
              same storage and type this code. Then allow it here.
            </p>
            <CodeBox />
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {!isAdding && (
            <Button look="primary" onClick={() => setIsAdding(true)}>
              Add another device
            </Button>
          )}
          <Button look={isAdding ? "primary" : "quiet"} onClick={onDone}>
            {isAdding ? "Done" : "Later"}
          </Button>
        </div>
      </div>
    );
  }
  return <NameStep way={way} onDone={way === "new" ? () => setStep("code") : onDone} />;
}

function NameStep({ way, onDone }: { way: SetupWay; onDone: () => void }) {
  const [name, setName] = useState(DEVICE_NAMES[platform.target]);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const { status } = useSync();

  const go = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setIsBusy(true);
    try {
      if (way === "new") await ask("sync.setUp", { name: name.trim() });
      else await ask("sync.join", { name: name.trim(), code: code.trim() });
      await refreshSync();
      onDone();
    } catch (failed) {
      const { title, help } = describeError(failed);
      const isBadCode = (failed as { code?: string }).code === "INVALID";
      setError(
        isBadCode ? "That sync code isn't right. Check it and try again." : `${title}. ${help}`,
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void go(event)}>
      {way === "join" && (
        <Field label="Sync code" help="Your other device shows it under Settings, Sync.">
          {(id) => (
            <TextArea
              id={id}
              rows={2}
              value={code}
              required
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(event) => setCode(event.target.value)}
              className="font-mono"
            />
          )}
        </Field>
      )}
      <Field label="Name of this device" help="So you can tell your devices apart.">
        {(id) => (
          <TextInput
            id={id}
            value={name}
            required
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      {way === "join" && status.state === "off" && (
        <p className="text-[13px] leading-snug text-muted">
          Stories already on this device are kept, and a safety copy is made first.
        </p>
      )}
      {error && (
        <p role="alert" className="text-[13px] leading-snug text-danger">
          {error}
        </p>
      )}
      <Button look="primary" type="submit" isBusy={isBusy} className="self-start">
        {way === "new" ? "Start syncing" : "Join"}
      </Button>
    </form>
  );
}
