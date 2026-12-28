import type { StreamReveal } from "@thelazyinn/core";
import { memo } from "react";
import { useSettings } from "../../lib/settings";
import { RichMarkdown } from "../../ui/RichMarkdown";
import type { ResolvedMark } from "../addons/AddonDraw";
import { useRevealHaptics } from "./haptics";
import { InkDots } from "./MessageParts";
import { useStreamReveal } from "./streamReveal";

/** Roleplay message prose: *actions* quiet, “dialogue” coloured, full GFM, auto-healed while streaming. */
export const Prose = memo(function Prose({
  text,
  allowImages = false,
  isStreaming = false,
  revealMode,
  marks,
  chatId,
  messageId,
}: {
  text: string;
  allowImages?: boolean;
  isStreaming?: boolean;
  revealMode?: StreamReveal;
  marks?: ResolvedMark[];
  chatId?: string;
  messageId?: string;
}) {
  const settings = useSettings();
  const savedReveal = settings?.streamReveal ?? "smooth";
  const { shownText, activeReveal, hasPendingParagraph, staticWords } = useStreamReveal(
    text,
    isStreaming,
    revealMode ?? savedReveal,
  );
  useRevealHaptics(shownText, isStreaming);

  if (!shownText && (isStreaming || hasPendingParagraph)) {
    return <InkDots />;
  }

  return (
    <>
      <RichMarkdown
        text={shownText}
        mode="prose"
        allowImages={allowImages}
        isStreaming={isStreaming}
        reveal={activeReveal}
        revealLook={settings?.revealLook}
        staticWords={staticWords}
        marks={marks}
        chatId={chatId}
        messageId={messageId}
      />
      {activeReveal === "paragraph" && hasPendingParagraph && (
        <p
          className="inn-shimmer mt-2 font-sans text-xs font-medium"
          role="status"
          aria-label="Writing"
        >
          Writing…
        </p>
      )}
    </>
  );
});
