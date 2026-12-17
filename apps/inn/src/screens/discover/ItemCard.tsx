import { useEffect, useState } from "react";
import { Button, cx } from "../../ui/controls";

export type CardData = {
  key: string;
  name: string;
  author: string;
  summary: string;
  tags: string[];
  meta: string;
  mark?: "installed" | "update" | undefined;
  thumbnail: () => Promise<string | undefined>;
  onOpen?: () => void;
  onAdd: () => Promise<void>;
};

export function ItemCard({ card }: { card: CardData }) {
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
  return (
    <li
      className={cx(
        "flex gap-3 rounded-2xl border border-line bg-card p-3 shadow-[var(--shadow-card)] transition-[border-color] duration-150",
        card.onOpen && "hover:border-primary/50",
      )}
    >
      <button
        type="button"
        disabled={!card.onOpen}
        onClick={card.onOpen}
        aria-label={`View details for ${card.name}`}
        className={cx(
          "flex aspect-2/3 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-hairline bg-accent font-reading text-xl font-semibold text-primary",
          !card.onOpen && "cursor-default",
        )}
      >
        {picture ? (
          <img src={picture} alt="" className="size-full object-cover object-top" />
        ) : (
          <span aria-hidden>{[...card.name][0]}</span>
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {card.onOpen ? (
          <button
            type="button"
            onClick={card.onOpen}
            className="text-left font-semibold text-text hover:text-primary"
          >
            {card.name}
          </button>
        ) : (
          <h3 className="font-semibold">{card.name}</h3>
        )}
        <p className="text-xs text-muted">
          {card.author && `${card.author} · `}
          {card.meta}
        </p>
        {card.summary && <p className="line-clamp-3 text-sm text-text/90">{card.summary}</p>}
        {card.tags.length > 0 && (
          <p className="truncate text-xs text-muted">{card.tags.join(" · ")}</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1.5">
          <Button
            size="sm"
            look={card.mark === "installed" ? "quiet" : "tint"}
            disabled={card.mark === "installed"}
            isBusy={isBusy}
            onClick={async () => {
              setIsBusy(true);
              try {
                await card.onAdd();
              } finally {
                setIsBusy(false);
              }
            }}
            aria-label={`${label} ${card.name}`}
          >
            {label}
          </Button>
          {card.onOpen && (
            <Button size="sm" look="quiet" onClick={card.onOpen}>
              Details
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}
