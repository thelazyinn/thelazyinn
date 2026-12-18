import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { ask } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";

/** The sync code, to be saved and typed on other devices. */
export function CodeBox() {
  const [code, setCode] = useState<string>();
  const { attempt, toast } = useFeedback();
  useEffect(() => {
    void attempt(async () => setCode(await ask("sync.code")));
  }, [attempt]);
  if (!code) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <code className="rounded-xl border border-hairline bg-bg p-3 font-mono text-sm break-all select-all">
        {code}
      </code>
      <p className="text-[13px] leading-snug text-muted">
        Save this somewhere safe. You type it on each new device. Nobody can recover it, us
        included, and anyone who has it and your storage can read your stories.
      </p>
      <Button
        size="sm"
        className="self-start"
        onClick={() =>
          void attempt(async () => {
            await navigator.clipboard.writeText(code);
            toast("Code copied");
          })
        }
      >
        <Copy aria-hidden />
        Copy the code
      </Button>
    </div>
  );
}
