import { useState } from "react";
import { usePicture } from "../../lib/engine";
import { cx } from "../../ui/controls";

/** Three dots that stand in for words the AI hasn't written yet. */
export function InkDots() {
  return (
    <span className="inn-ink" role="status" aria-label="Writing">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Picture({ hash, alt }: { hash: string; alt?: string }) {
  const url = usePicture(hash);
  const [isBig, setBig] = useState(false);
  if (!url)
    return (
      <div className="size-24 motion-safe:animate-pulse rounded-control bg-accent" aria-hidden />
    );
  return (
    <button
      type="button"
      onClick={() => setBig(!isBig)}
      aria-label={isBig ? "Make the picture smaller" : "Show the picture larger"}
      className="max-w-full overflow-hidden rounded-control border border-hairline"
    >
      <img
        src={url}
        alt={alt ?? "Attachment"}
        className={cx("max-w-full object-contain", isBig ? "max-h-[80dvh]" : "max-h-64")}
      />
    </button>
  );
}
