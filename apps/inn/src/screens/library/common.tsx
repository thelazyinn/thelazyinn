import type { LibraryKind } from "@thelazyinn/core";
import { ImagePlus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ask, platform, usePicture } from "../../lib/engine";
import { Button, cx, TextInput } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";

export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
        aria-hidden
      />
      <TextInput
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pl-9 touch:pl-11"
      />
    </div>
  );
}

/** Saves a file the app made through the device's own save step. */
export function useExport() {
  const { attempt, toast } = useFeedback();
  return (kind: Exclude<LibraryKind, "personas">, id: string, format?: "png" | "json") =>
    attempt(async () => {
      const file = await ask("library.export", { kind, id, format });
      const result = await platform.saveFile(file);
      if (result === "saved") toast(`Saved ${file.name}`);
    });
}

const IMAGES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function useBlobUrl(blob: Blob | null | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/**
 * Choose or remove a picture. `picture` is undefined while the saved one stays, a file when a new
 * one was chosen and null once removed.
 */
export function PictureField({
  label,
  name,
  savedHash,
  picture,
  onChange,
  shape,
}: {
  label: string;
  name: string;
  savedHash: string | null;
  picture: Blob | null | undefined;
  onChange: (picture: Blob | null) => void;
  shape: "portrait" | "round";
}) {
  const { attempt } = useFeedback();
  const saved = usePicture(picture === undefined ? savedHash : null);
  const chosen = useBlobUrl(picture);
  const url = picture === undefined ? saved : chosen;
  const hasPicture = picture === undefined ? savedHash !== null : picture !== null;

  const choose = () =>
    attempt(async () => {
      const [file] = await platform.pickFiles({ accept: IMAGES });
      if (file) onChange(file.content);
    });

  return (
    <div className="flex flex-wrap items-center gap-4">
      <button
        type="button"
        onClick={choose}
        aria-label={`${label}: choose a picture`}
        className={cx(
          "flex shrink-0 items-center justify-center overflow-hidden border border-line bg-accent text-muted transition hover:border-primary",
          shape === "portrait" ? "aspect-2/3 w-28 rounded-control" : "size-24 rounded-full",
        )}
      >
        {url ? (
          <img src={url} alt="" className="size-full object-cover object-top" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs">
            <ImagePlus className="size-6" aria-hidden />
            {name.trim() ? "" : "Add"}
          </span>
        )}
      </button>
      <div className="flex flex-col items-start gap-1">
        <Button onClick={choose}>{hasPicture ? "Change picture" : "Choose a picture"}</Button>
        {hasPicture && (
          <Button look="quiet" onClick={() => onChange(null)}>
            <X className="size-4" aria-hidden />
            Remove picture
          </Button>
        )}
      </div>
    </div>
  );
}
