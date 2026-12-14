import { useEffect, useState } from "react";
import { Button } from "../../ui/controls";

export type CardData = {
  key: string;
  name: string;
  author: string;
  summary: string;
  tags: string[];
  meta: string;
  mark?: "installed" | "update" | undefined;
  thumbnail: () => Promise<string | undefined>;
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
    <li className="flex gap-3 rounded-2xl border border-line bg-card p-3">
      <div className="flex aspect-2/3 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent font-semibold text-primary">
        {picture ? (
          <img src={picture} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden>{[...card.name][0]}</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="font-semibold">{card.name}</h3>
        <p className="text-xs text-muted">
          {card.author && `${card.author} · `}
          {card.meta}
        </p>
        {card.summary && <p className="line-clamp-4 text-sm">{card.summary}</p>}
        {card.tags.length > 0 && <p className="text-xs text-muted">{card.tags.join(" · ")}</p>}
        <Button
          look={card.mark === "installed" ? "quiet" : "primary"}
          className="mt-1 self-start"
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
      </div>
    </li>
  );
}
