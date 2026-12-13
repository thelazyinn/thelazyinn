import { LoaderCircle } from "lucide-react";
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
      return `${name} is getting ready…`;
    case "waiting":
      return `Waiting for ${name}…`;
    case "writing":
      return `${name} is writing…`;
    case "saving":
      return "Saving…";
    case "addons":
      return "Addons are finishing up…";
    default:
      return "";
  }
}

/** Where the reply is right now, with a way to stop it or skip the addons. */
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
    <div role="status" className="flex items-center gap-3 px-3 py-2 font-sans text-sm text-muted">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      <span className="flex-1">{words(turn, speaker)}</span>
      {turn.stage === "addons" && (
        <Button onClick={() => void attempt(() => ask("turn.skipAddons", { chatId }))}>Skip</Button>
      )}
      <Button look="quiet" onClick={() => void attempt(() => ask("turn.stop", { chatId }))}>
        Stop
      </Button>
    </div>
  );
}
