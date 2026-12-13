import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePicture } from "../../lib/engine";
import { cx } from "../../ui/controls";
import { RichMarkdown } from "../../ui/RichMarkdown";

/** The AI's thinking, kept quiet until tapped, with shimmer while live and Markdown when expanded. */
export function Thinking({ text, isLive }: { text: string; isLive: boolean }) {
  const [isOpen, setOpen] = useState(false);
  const startedAt = useRef<number | null>(isLive ? Date.now() : null);
  const [seconds, setSeconds] = useState<number>();

  useEffect(() => {
    if (isLive) {
      startedAt.current ??= Date.now();
      return;
    }
    if (startedAt.current !== null) {
      setSeconds(Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)));
      startedAt.current = null;
    }
  }, [isLive]);

  const label = isLive ? "Thinking…" : seconds ? `Thought for ${seconds}s` : "Thinking";

  return (
    <div className="mb-2 font-sans text-[13px]">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="inline-flex min-h-7 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-accent/60 hover:text-text"
      >
        <ChevronRight
          className={cx("size-3.5 transition-transform duration-150", isOpen && "rotate-90")}
          aria-hidden
        />
        <span className={cx(isLive && "inn-shimmer")}>{label}</span>
      </button>
      {isOpen && (
        <div className="mt-1.5 rounded-r-xl border-l-2 border-line-soft bg-surface/50 px-3 py-2 text-[13px] text-muted">
          <RichMarkdown text={text} mode="notes" isStreaming={isLive} />
        </div>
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
      className="max-w-full overflow-hidden rounded-xl border border-hairline"
    >
      <img
        src={url}
        alt={alt ?? "Attachment"}
        className={cx("max-w-full object-contain", isBig ? "max-h-[80dvh]" : "max-h-64")}
      />
    </button>
  );
}
