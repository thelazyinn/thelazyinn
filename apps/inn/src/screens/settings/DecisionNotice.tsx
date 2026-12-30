import { href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";

/** Shown where something works badly, or not at all, without a decision model. */
export function DecisionNotice({ children }: { children: string }) {
  const settings = useSettings();
  if (!settings || settings.decisionModel) return null;
  return (
    <p className="rounded-control border border-hairline bg-surface px-3 py-2 text-label leading-normal text-muted touch:px-4 touch:py-3">
      {children}{" "}
      <a className="text-primary underline" href={href("settings", "models")}>
        Choose a decision model
      </a>
    </p>
  );
}
