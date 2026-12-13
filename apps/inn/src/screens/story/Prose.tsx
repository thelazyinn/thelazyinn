import { memo } from "react";
import { RichMarkdown } from "../../ui/RichMarkdown";

/** Roleplay message prose: *actions* quiet, “dialogue” coloured, full GFM, auto-healed while streaming. */
export const Prose = memo(function Prose({
  text,
  isStreaming = false,
}: {
  text: string;
  isStreaming?: boolean;
}) {
  return <RichMarkdown text={text} mode="prose" isStreaming={isStreaming} />;
});
