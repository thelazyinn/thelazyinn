import { memo } from "react";
import { RichMarkdown } from "../../ui/RichMarkdown";
import type { ResolvedMark } from "../addons/AddonDraw";

/** Roleplay message prose: *actions* quiet, “dialogue” coloured, full GFM, auto-healed while streaming. */
export const Prose = memo(function Prose({
  text,
  isStreaming = false,
  marks,
  chatId,
  messageId,
}: {
  text: string;
  isStreaming?: boolean;
  marks?: ResolvedMark[];
  chatId?: string;
  messageId?: string;
}) {
  return (
    <RichMarkdown
      text={text}
      mode="prose"
      isStreaming={isStreaming}
      marks={marks}
      chatId={chatId}
      messageId={messageId}
    />
  );
});
