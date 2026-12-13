import { ChevronRight, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { usePicture } from "../../lib/engine";
import { cx } from "../../ui/controls";

/** The AI's thinking, kept out of the way until asked for. */
export function Thinking({ text, isLive }: { text: string; isLive: boolean }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="my-1 font-sans text-sm">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-muted hover:text-text md:min-h-8"
      >
        {isLive ? (
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <ChevronRight className={cx("size-3.5 transition", isOpen && "rotate-90")} aria-hidden />
        )}
        Thinking
      </button>
      {isOpen && (
        <p className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3 text-muted italic">
          {text}
        </p>
      )}
    </div>
  );
}

export function Picture({ hash, alt }: { hash: string; alt?: string }) {
  const url = usePicture(hash);
  const [isBig, setBig] = useState(false);
  if (!url) return <div className="size-24 animate-pulse rounded-xl bg-accent" aria-hidden />;
  return (
    <button
      type="button"
      onClick={() => setBig(!isBig)}
      aria-label={isBig ? "Make the picture smaller" : "Show the picture larger"}
      className="max-w-full overflow-hidden rounded-xl"
    >
      <img
        src={url}
        alt={alt ?? "Attachment"}
        className={cx("max-w-full object-contain", isBig ? "max-h-[80dvh]" : "max-h-64")}
      />
    </button>
  );
}
