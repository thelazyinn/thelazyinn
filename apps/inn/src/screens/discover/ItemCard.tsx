import { Check, LoaderCircle, Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, cx } from "../../ui/controls";

export type CardData = {
  key: string;
  name: string;
  author: string;
  summary: string;
  tags: string[];
  /** Shown when a tab mixes item kinds (e.g. Look, Preset, Lorebook). */
  kindLabel?: string;
  mark?: "installed" | "update" | undefined;
  thumbnail: () => Promise<string | undefined>;
  onOpen?: () => void;
  onAdd: () => Promise<void>;
};

export type CardLayout = "grid" | "list";

export function ItemCard({ card, layout = "grid" }: { card: CardData; layout?: CardLayout }) {
  const [picture, setPicture] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  useEffect(() => {
    let wanted = true;
    card.thumbnail().then((url) => wanted && setPicture(url));
    return () => {
      wanted = false;
    };
  }, [card]);

  const label = card.mark === "installed" ? "Added" : card.mark === "update" ? "Update" : "Add";
  const byline = [card.kindLabel, card.author].filter(Boolean).join(" · ");
  const add = async () => {
    setIsBusy(true);
    try {
      await card.onAdd();
    } finally {
      setIsBusy(false);
    }
  };
  const icon = isBusy ? (
    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
  ) : card.mark === "installed" ? (
    <Check className="size-4" aria-hidden />
  ) : card.mark === "update" ? (
    <RefreshCw className="size-3.5" aria-hidden />
  ) : (
    <Plus className="size-4" aria-hidden />
  );

  if (layout === "grid") {
    return (
      <li className="group relative flex flex-col gap-2">
        <div
          className={cx(
            "relative flex aspect-2/3 w-full items-center justify-center overflow-hidden rounded-card border border-hairline bg-gradient-to-b from-accent to-surface font-reading text-4xl font-semibold text-primary shadow-[var(--shadow-card)] transition-[border-color,transform]",
            card.onOpen && "group-hover:-translate-y-0.5 group-hover:border-primary/60",
          )}
        >
          {picture ? (
            <img src={picture} alt="" className="size-full object-cover object-top" />
          ) : (
            <span aria-hidden>{[...card.name][0]}</span>
          )}
          <button
            type="button"
            disabled={card.mark === "installed" || isBusy}
            onClick={() => void add()}
            aria-label={`${label} ${card.name}`}
            title={label}
            className={cx(
              "absolute right-2 bottom-2 z-10 inline-flex size-8 before:absolute before:-inset-2 before:content-[''] items-center justify-center rounded-button border shadow-[var(--shadow-float)] transition-[background-color,color,border-color,transform] active:scale-90 disabled:active:scale-100",
              card.mark === "installed"
                ? "border-primary/30 bg-card text-primary"
                : "border-hairline bg-card text-text hover:border-primary/50 hover:bg-card hover:text-primary",
            )}
          >
            {icon}
          </button>
        </div>
        <div className="min-w-0 px-0.5">
          {card.onOpen ? (
            <button
              type="button"
              onClick={card.onOpen}
              className="block w-full truncate text-left text-sm font-semibold text-text outline-offset-4 transition-colors after:absolute after:inset-0 group-hover:text-primary"
            >
              {card.name}
            </button>
          ) : (
            <h3 className="truncate text-sm font-semibold text-text">{card.name}</h3>
          )}
          {byline && <p className="mt-0.5 truncate text-xs text-muted">{byline}</p>}
        </div>
      </li>
    );
  }

  return (
    <li
      className={cx(
        "group relative flex gap-3.5 rounded-card border border-line bg-card p-2 shadow-[var(--shadow-card)] transition-[border-color] touch:p-3",
        card.onOpen && "hover:border-primary/50",
      )}
    >
      <div className="flex aspect-2/3 w-28 shrink-0 self-start items-center justify-center overflow-hidden rounded-part border border-hairline bg-gradient-to-b from-accent to-surface font-reading text-3xl font-semibold text-primary sm:w-32">
        {picture ? (
          <img src={picture} alt="" className="size-full object-cover object-top" />
        ) : (
          <span aria-hidden>{[...card.name][0]}</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-0.5 pr-1">
        {card.onOpen ? (
          <button
            type="button"
            onClick={card.onOpen}
            className="line-clamp-1 text-left text-lead leading-normal font-semibold text-text outline-offset-4 transition-colors after:absolute after:inset-0 group-hover:text-primary"
          >
            {card.name}
          </button>
        ) : (
          <h3 className="line-clamp-1 text-lead leading-normal font-semibold text-text">
            {card.name}
          </h3>
        )}
        {byline && <p className="mt-0.5 truncate text-xs text-muted">{byline}</p>}
        {card.summary && (
          <p className="mt-2 line-clamp-3 text-label leading-relaxed text-text/85">
            {card.summary}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
          <p className="min-w-0 truncate text-xs text-muted">{card.tags.slice(0, 3).join(" · ")}</p>
          <Button
            size="xs"
            look={card.mark === "installed" ? "quiet" : "tint"}
            disabled={card.mark === "installed"}
            isBusy={isBusy}
            onClick={() => void add()}
            aria-label={`${label} ${card.name}`}
            className="relative z-10 shrink-0"
          >
            {!isBusy && icon}
            {label}
          </Button>
        </div>
      </div>
    </li>
  );
}
