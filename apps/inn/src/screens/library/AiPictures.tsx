import type { ModelRef } from "@thelazyinn/core";
import { ImagePlus, X } from "lucide-react";
import { type Dispatch, type SetStateAction, useState } from "react";
import { ask, platform, usePicture, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button, IconButton } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";

const IMAGES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_PICTURES = 4;

/** Whether the model that will write is known not to see pictures. */
export function useIsBlind(model: ModelRef | null): boolean {
  const settings = useSettings();
  const inUse =
    model ?? settings?.tidyModel ?? settings?.helperModel ?? settings?.mainModel ?? null;
  const { data: models } = useQuery(
    "models.list",
    inUse ? { connectionId: inUse.connectionId } : null,
    ["models"],
  );
  return models?.find((row) => row.id === inUse?.modelId)?.info.pictures === false;
}

/** Up to four pictures for the AI to look at. */
export function PicturesToSee({
  pictures,
  onChange,
  isDisabled,
  onAdding,
}: {
  pictures: string[];
  onChange: Dispatch<SetStateAction<string[]>>;
  isDisabled: boolean;
  /** Tells whether pictures are still being added. */
  onAdding: (isAdding: boolean) => void;
}) {
  const { attempt } = useFeedback();
  const [isAdding, setAdding] = useState(false);
  const add = async () => {
    const room = MAX_PICTURES - pictures.length;
    if (room <= 0) return;
    setAdding(true);
    onAdding(true);
    await attempt(async () => {
      const files = await platform.pickFiles({ accept: IMAGES, multiple: true });
      for (const file of files.slice(0, room)) {
        const { hash } = await ask("files.add", { file: file.content });
        onChange((current) =>
          current.includes(hash) || current.length >= MAX_PICTURES ? current : [...current, hash],
        );
      }
    });
    setAdding(false);
    onAdding(false);
  };
  return (
    <>
      {pictures.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {pictures.map((hash) => (
            <Thumbnail
              key={hash}
              hash={hash}
              disabled={isDisabled}
              onRemove={() => onChange((current) => current.filter((item) => item !== hash))}
            />
          ))}
        </div>
      )}
      {pictures.length < MAX_PICTURES && (
        <div className="flex">
          <Button size="sm" isBusy={isAdding} disabled={isDisabled} onClick={() => void add()}>
            {!isAdding && <ImagePlus aria-hidden />}
            {pictures.length === 0 ? "Choose pictures" : "Add pictures"}
          </Button>
        </div>
      )}
    </>
  );
}

function Thumbnail({
  hash,
  disabled,
  onRemove,
}: {
  hash: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const url = usePicture(hash);
  return (
    <div className="relative size-24 shrink-0 overflow-hidden rounded-control border border-line bg-accent">
      {url && <img src={url} alt="" className="size-full object-cover object-top" />}
      <div className="absolute top-1 right-1">
        <IconButton
          label="Remove picture"
          size="xs"
          disabled={disabled}
          onClick={onRemove}
          className="bg-bg/85 text-text hover:bg-bg"
        >
          <X />
        </IconButton>
      </div>
    </div>
  );
}
