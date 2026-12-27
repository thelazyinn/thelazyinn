import type { CastColor, CastMember } from "@thelazyinn/core";
import { ask, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button, cx } from "../../ui/controls";
import { Portrait } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { InkDots } from "./MessageParts";
import type { TurnInfo } from "./useStory";

function words(turn: TurnInfo, speaker: string | undefined, progress: string): string {
  const name = speaker ?? "The AI";
  switch (turn.stage) {
    case "choosingSpeaker":
      return "Choosing who speaks…";
    case "preparing":
      return `${name} is gathering thoughts…`;
    case "remembering":
      return `Remembering the oldest part of the story…${progress}`;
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

/** Stands where the reply will appear until the reply itself does, then steps aside. */
export function TurnLine({
  chatId,
  turn,
  member,
  hasReply,
  tint,
}: {
  chatId: string;
  turn: TurnInfo;
  member: CastMember | undefined;
  hasReply: boolean;
  tint?: CastColor;
}) {
  const { attempt } = useFeedback();
  const chatStyle = useSettings()?.chatStyle ?? "bubbles";
  const isRemembering = turn.stage === "remembering";
  const memory = useQuery("memory.state", isRemembering ? { chatId } : null, ["memory"]).data;
  const progress =
    memory?.kind === "writing" && memory.total > 1 ? ` ${memory.done} of ${memory.total}` : "";
  const speaker = member?.name;
  const isAfterwards = turn.stage === "saving" || turn.stage === "addons";
  if (hasReply && !isAfterwards) return null;
  if (!isAfterwards && chatStyle !== "bubbles") {
    return (
      <p
        role="status"
        className={cx(
          "flex items-center gap-2.5 py-1 font-sans text-xs font-medium",
          chatStyle === "script" && "max-md:pl-4 md:pl-[calc(var(--script-names)+1.25rem)]",
        )}
      >
        <InkDots />
        <span className="inn-shimmer tabular-nums">{words(turn, speaker, progress)}</span>
      </p>
    );
  }
  if (!isAfterwards && member) {
    return (
      <div
        role="status"
        data-tint={tint}
        className="relative flex items-start py-1 font-sans md:gap-3"
      >
        {member && (
          <Portrait
            name={member.name}
            hash={member.avatarHash}
            className="inn-breathing w-6 rounded-tail max-md:absolute max-md:top-1 max-md:left-0 max-md:aspect-square md:mt-4.5 md:w-9 md:rounded-part"
            letterClassName="text-xs"
          />
        )}
        <div className="min-w-0">
          <span className="inn-shimmer mb-0.5 block tabular-nums px-0.5 text-xs font-medium max-md:mb-1 max-md:pl-8 max-md:leading-6">
            {words(turn, speaker, progress)}
          </span>
          <div className="inline-flex min-h-11 items-center rounded-card rounded-tl-tail border border-bubble-who-line bg-bubble-who px-4 shadow-[var(--shadow-card)]">
            <InkDots />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 px-2 py-2 font-sans text-label text-muted"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary/80" aria-hidden />
      <span className="inn-shimmer flex-1 font-medium tabular-nums">
        {words(turn, speaker, progress)}
      </span>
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
