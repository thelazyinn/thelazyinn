import type { ModelRef } from "@thelazyinn/core";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Field } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { Problem } from "../pictures/PictureSheet";
import { ModelPicker } from "../settings/ModelPicker";
import { copyName } from "./logic";

/** Has the AI group a preset's switches better. The result is a copy. */
export function TidySheet({
  id,
  name,
  onClose,
}: {
  id: string;
  name: string;
  onClose: () => void;
}) {
  const { toast } = useFeedback();
  const [model, setModel] = useState<ModelRef | null>(null);
  const [error, setError] = useState<unknown>();
  const [isRunning, setRunning] = useState(false);
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const run = async () => {
    setRunning(true);
    setError(undefined);
    try {
      const made = await ask("presets.tidy", { id, name: copyName(name), model });
      toast("Saved a tidied copy");
      if (!isOpen.current) return;
      onClose();
      go("library", "presets", made.id);
    } catch (problem) {
      if (isOpen.current) setError(problem);
    } finally {
      if (isOpen.current) setRunning(false);
    }
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      title="Tidy up with AI"
      description="Your AI sorts the switches into a few clear groups and gives them plain names. You get a copy, and this preset stays as it is."
      footer={
        <Button look="primary" onClick={() => void run()} disabled={isRunning}>
          {isRunning && (
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          )}
          {isRunning ? "Tidying…" : "Tidy up"}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Model">
          {(field) => (
            <ModelPicker id={field} value={model} onChange={setModel} emptyLabel="Main model" />
          )}
        </Field>
        <p className="text-label leading-normal text-muted">
          This sends the whole preset to your AI service, up to three times. It can cost money.
          Check the copy before you use it, since the AI may have moved or renamed switches.
        </p>
        {error !== undefined && <Problem error={error} />}
      </div>
    </Sheet>
  );
}
