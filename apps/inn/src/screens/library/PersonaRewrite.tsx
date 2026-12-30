import type { ModelRef, PersonaField } from "@thelazyinn/core";
import { RefreshCw, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, TextArea } from "../../ui/controls";
import { CancelButton, Sheet, SheetPresence } from "../../ui/overlays";
import { Problem } from "../pictures/PictureSheet";
import { ModelPicker } from "../settings/ModelPicker";
import { OldAndNew, WritingNote } from "./CardAssistSheets";

type Fields = { name: string; description: string; looks: string };
const LABELS: Record<PersonaField, string> = { description: "About you", looks: "Looks" };

/** A button that has the AI change one field of a persona. It only fills the field in. */
export function RefineButton({
  persona,
  field,
  onApply,
}: {
  persona: Fields;
  field: PersonaField;
  onApply: (value: string) => void;
}) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button
        look="quiet"
        size="xs"
        aria-label={`Refine ${LABELS[field].toLowerCase()} with AI`}
        disabled={!persona[field].trim()}
        onClick={() => setOpen(true)}
      >
        <Wand2 aria-hidden />
        Refine with AI
      </Button>
      <SheetPresence>
        {isOpen && (
          <Refine
            persona={persona}
            field={field}
            onApply={onApply}
            onClose={() => setOpen(false)}
          />
        )}
      </SheetPresence>
    </>
  );
}

function Refine({
  persona,
  field,
  onApply,
  onClose,
}: {
  persona: Fields;
  field: PersonaField;
  onApply: (value: string) => void;
  onClose: () => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [model, setModel] = useState<ModelRef | null>(null);
  const [draft, setDraft] = useState<string>();
  const [showsOriginal, setShowsOriginal] = useState(false);
  const [error, setError] = useState<unknown>();
  const [isBusy, setBusy] = useState(false);
  const hasDraft = draft !== undefined;

  const write = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const { value } = await ask("personas.rewriteField", { persona, field, instruction, model });
      setDraft(value);
      setShowsOriginal(false);
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      asksFirst
      isChanged={hasDraft}
      title={`Refine ${LABELS[field].toLowerCase()}`}
      footer={
        <>
          <CancelButton size="sm" disabled={isBusy} />
          <Button
            size="sm"
            look={hasDraft ? "soft" : "primary"}
            isBusy={isBusy && !hasDraft}
            disabled={isBusy}
            onClick={() => void write()}
          >
            {hasDraft ? <RefreshCw aria-hidden /> : !isBusy && <Wand2 aria-hidden />}
            {hasDraft ? "Try again" : "Write"}
          </Button>
          {hasDraft && (
            <Button
              look="primary"
              size="sm"
              disabled={isBusy || !draft.trim()}
              onClick={() => {
                onApply(draft.trim());
                onClose();
              }}
            >
              Use this
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="What should change?" help="Leave blank for a fresh take that still fits.">
          {(id) => (
            <TextArea
              id={id}
              rows={3}
              disabled={isBusy}
              value={instruction}
              placeholder={
                field === "looks"
                  ? "e.g. Shorter hair, and a scar on the left hand."
                  : "e.g. Shorter, and more secretive about the past."
              }
              onChange={(event) => setInstruction(event.target.value)}
            />
          )}
        </Field>
        <Field label="Model">
          {(id) => (
            <ModelPicker
              id={id}
              value={model}
              emptyLabel="Use the helper model"
              onChange={setModel}
            />
          )}
        </Field>
        {isBusy && <WritingNote>Writing…</WritingNote>}
        {!isBusy && error !== undefined && <Problem error={error} />}
        {hasDraft && (
          <div className="flex flex-col gap-3">
            <OldAndNew
              label="text"
              original={persona[field]}
              value={draft}
              onChange={setDraft}
              isDisabled={isBusy}
              showsOriginal={showsOriginal}
              onShowOriginal={setShowsOriginal}
            />
          </div>
        )}
      </div>
    </Sheet>
  );
}
