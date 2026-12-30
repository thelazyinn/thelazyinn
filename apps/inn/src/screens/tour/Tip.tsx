import { X } from "lucide-react";
import { closeTip, TIPS, type TipId, useIsWaiting } from "../../lib/tips";
import { useTour } from "../../lib/tour";
import { IconButton } from "../../ui/controls";
import { Drawing } from "../../ui/drawings";
import { Unfold } from "../../ui/motion";

/** A short hint at the top of a page, until it is closed or `isUsed` shows it isn't needed. */
export function Tip({ id, isUsed = false }: { id: TipId; isUsed?: boolean }) {
  const isWaiting = useIsWaiting(id);
  const isTouring = useTour() !== null;
  const { title, text } = TIPS[id];
  return (
    <Unfold isOpen={isWaiting && !isUsed && !isTouring}>
      <aside
        aria-label={title}
        className="mb-6 flex items-start gap-3 rounded-panel bg-second/12 py-3 pr-2 pl-4"
      >
        <Drawing name="lantern" size="tip" className="-ml-1 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{title}</p>
          <p className="mt-0.5 text-label leading-normal text-muted text-pretty">{text}</p>
        </div>
        <IconButton label="Close this tip" size="xs" onClick={() => closeTip(id)}>
          <X />
        </IconButton>
      </aside>
    </Unfold>
  );
}
