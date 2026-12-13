import { ask } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import type { TurnInfo } from "./useStory";

function words(turn: TurnInfo, speaker: string | undefined): string {
  const name = speaker ?? "The AI";
  switch (turn.stage) {
    case "choosingSpeaker":
      return "Choosing who speaks…";
    case "preparing":
      return `${name} is gathering thoughts…`;
    case "waiting":
      return `${name} is thinking…`;
    case "writing":
      return `${name} is writing…`;
    case "saving":
      return "Saving…";
    case "addons":
      return "Finishing up…";
    default:
      return "";
  }
}

/** Calm shimmering status line while a reply is underway. */
export function TurnLine({
  chatId,
  turn,
  speaker,
}: {
  chatId: string;
  turn: TurnInfo;
  speaker: string | undefined;
}) {
  const { attempt } = useFeedback();
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 px-2 py-2 font-sans text-[13px] text-muted"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary/80" aria-hidden />
      <span className="inn-shimmer flex-1 font-medium">{words(turn, speaker)}</span>
      {turn.stage === "addons" && (
        <Button
          size="xs"
          look="quiet"
          onClick={() => void attempt(() => ask("turn.skipAddons", { chatId }))}
        >
          Skip
        </Button>
      )}
    </div>
  );
}
