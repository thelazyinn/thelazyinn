import type { CastMember, ModelRef } from "@thelazyinn/core";
import { LoaderCircle, RefreshCw, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { CancelButton, Sheet, SheetPresence, useFeedback } from "../../ui/overlays";
import { Problem } from "../pictures/PictureSheet";
import { ModelPicker } from "../settings/ModelPicker";

/** Write or generate a new opening message for a story before the first reply is sent. */
export function OpeningSheet({
  chatId,
  cast,
  hasExisting,
  isOpen,
  onClose,
}: {
  chatId: string;
  cast: readonly CastMember[];
  hasExisting: boolean;
  isOpen: boolean;
  onClose: () => void;
}) {
  return (
    <SheetPresence>
      {isOpen && <Open chatId={chatId} cast={cast} hasExisting={hasExisting} onClose={onClose} />}
    </SheetPresence>
  );
}

function Open({
  chatId,
  cast,
  hasExisting,
  onClose,
}: {
  chatId: string;
  cast: readonly CastMember[];
  hasExisting: boolean;
  onClose: () => void;
}) {
  const { attempt } = useFeedback();
  const [idea, setIdea] = useState("");
  const [model, setModel] = useState<ModelRef | null>(null);
  const [text, setText] = useState("");
  const [speakerId, setSpeakerId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>();
  const [isDrafting, setDrafting] = useState(false);
  const [isSaving, setSaving] = useState(false);

  const present = cast.filter((m) => m.kind === "ai" && !m.hasLeft);
  const castNote =
    present.length > 1
      ? `${present[0]?.name} opens the scene with all ${present.length} characters in context: ${present.map((m) => m.name).join(", ")}.`
      : hasExisting
        ? "Added alongside the existing greetings so you can swipe between them."
        : "Starts the story with this opening message.";

  const generate = async () => {
    setDrafting(true);
    setError(undefined);
    try {
      const next = await ask("chats.draftOpening", { chatId, idea, model });
      setText(next.text);
      setSpeakerId(next.speakerId);
    } catch (err) {
      setError(err);
    } finally {
      setDrafting(false);
    }
  };

  const save = async () => {
    if (!text.trim()) return;
    setSaving(true);
    const ok = await attempt(() =>
      ask("chats.addOpening", {
        chatId,
        text: text.trim(),
        ...(speakerId && { speakerId }),
      }),
    );
    setSaving(false);
    if (!ok) return;
    onClose();
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      asksFirst
      isChanged={text !== ""}
      title="New opening"
      description={castNote}
      isTall
      footer={
        <>
          <CancelButton size="sm" disabled={isSaving || isDrafting} />
          <Button
            look="primary"
            size="sm"
            isBusy={isSaving}
            disabled={isDrafting || !text.trim()}
            onClick={() => void save()}
          >
            {hasExisting ? "Add opening" : "Start with this"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 border-b border-hairline pb-4">
          <Field
            label="Idea for the AI (optional)"
            help="Leave blank to let the AI come up with a scene on its own."
          >
            {(id) => (
              <TextInput
                id={id}
                disabled={isDrafting}
                value={idea}
                placeholder="e.g. Everyone is trapped in a tavern during a sudden blizzard"
                onChange={(event) => setIdea(event.target.value)}
              />
            )}
          </Field>
          <Field label="Model">
            {(id) => (
              <ModelPicker
                id={id}
                value={model}
                emptyLabel="Use the story's model"
                onChange={setModel}
              />
            )}
          </Field>
          <div className="flex justify-end">
            <Button
              size="sm"
              look="tint"
              isBusy={isDrafting}
              disabled={isSaving}
              onClick={() => void generate()}
            >
              {!isDrafting && (text.trim() ? <RefreshCw aria-hidden /> : <Wand2 aria-hidden />)}
              {text.trim() ? "Generate again" : "Generate"}
            </Button>
          </div>
        </div>

        {isDrafting && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-control bg-surface px-3 py-2.5 text-label text-muted touch:px-4 touch:py-3"
          >
            <LoaderCircle
              className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
            Writing an opening…
          </p>
        )}

        {!isDrafting && error !== undefined && <Problem error={error} />}

        <Field
          label="Opening message"
          help="Write your own directly, or edit what the AI drafted. You can use {{char}} and {{user}}."
        >
          {(id) => (
            <TextArea
              id={id}
              rows={8}
              disabled={isDrafting || isSaving}
              value={text}
              placeholder="Write the opening scene…"
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
      </div>
    </Sheet>
  );
}
