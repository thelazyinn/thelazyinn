import { ImagePlus, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { PictureSheet } from "./PictureSheet";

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

/** Opens the picture sheet for a saved character or persona. Hidden until a painter is chosen. */
export function MakePortrait({
  characterId,
  personaId,
}: {
  characterId?: string;
  personaId?: string;
}) {
  const hasPainter = useSettings()?.picturePainter != null;
  const [isOpen, setOpen] = useState(false);
  if (!hasPainter) return null;
  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <Button size="sm" onClick={() => setOpen(true)}>
          <ImagePlus aria-hidden />
          Make a portrait
        </Button>
        <p className="text-xs leading-snug text-muted">Uses what you've saved so far.</p>
      </div>
      <PictureSheet
        target={{ purpose: "portrait", characterId, personaId }}
        isOpen={isOpen}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
