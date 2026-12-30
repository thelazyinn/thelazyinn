import { ImagePlus, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { PictureSheet, type PortraitDraft } from "./PictureSheet";

/** Asks the helper model to write a Looks text from the description. It only fills the field. */
export function DraftLooks({
  name,
  description,
  onDrafted,
}: {
  name: string;
  description: string;
  onDrafted: (looks: string) => void;
}) {
  const { attempt } = useFeedback();
  const [isBusy, setBusy] = useState(false);
  const draft = async () => {
    setBusy(true);
    await attempt(async () => {
      onDrafted((await ask("pictures.draftLooks", { name, description })).looks);
    });
    setBusy(false);
  };
  return (
    <div className="flex justify-end">
      <Button
        look="quiet"
        size="xs"
        isBusy={isBusy}
        disabled={!description.trim()}
        onClick={() => void draft()}
      >
        {!isBusy && <Wand2 aria-hidden />}
        Draft from description
      </Button>
    </div>
  );
}

/** Opens the picture sheet for a character or persona, or sends the user to pick a painter first. */
export function MakePortrait({
  characterId,
  personaId,
  draft,
  onPicked,
}: {
  characterId?: string;
  personaId?: string;
  draft?: PortraitDraft;
  onPicked?: (picture: Blob) => void;
}) {
  const hasPainter = useSettings()?.picturePainter != null;
  const [isOpen, setOpen] = useState(false);
  const isEmptyDraft =
    draft !== undefined &&
    !draft.name.trim() &&
    !draft.description.trim() &&
    !draft.looks.trim() &&
    !draft.scenario.trim() &&
    draft.references.length === 0;
  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <Button
          size="sm"
          disabled={hasPainter && isEmptyDraft}
          onClick={() => (hasPainter ? setOpen(true) : go("settings", "models", "pictures"))}
        >
          <ImagePlus aria-hidden />
          Make a portrait
        </Button>
        {!hasPainter ? (
          <p className="text-xs leading-normal text-muted">
            Choose a picture model in Settings → Models → Pictures first.
          </p>
        ) : (
          !draft && (
            <p className="text-xs leading-normal text-muted">Uses what you've saved so far.</p>
          )
        )}
      </div>
      {hasPainter && (
        <PictureSheet
          target={{ purpose: "portrait", characterId, personaId, draft }}
          isOpen={isOpen}
          onClose={() => setOpen(false)}
          onPicked={onPicked}
        />
      )}
    </>
  );
}
