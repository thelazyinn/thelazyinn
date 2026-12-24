import { Info } from "lucide-react";
import type { GuidePage } from "../lib/guidePages";
import { openGuide } from "../lib/guides";
import { IconButton } from "./controls";

/** A small button that opens the guide for the part of the app it stands beside. */
export function Guide({
  page,
  about,
  className,
}: {
  page: GuidePage;
  about: string;
  className?: string;
}) {
  return (
    <IconButton
      label={`Guide: ${about}`}
      size="xs"
      className={className}
      onClick={() => openGuide(page)}
    >
      <Info />
    </IconButton>
  );
}
