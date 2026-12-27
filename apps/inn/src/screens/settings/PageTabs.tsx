import { type ReactNode, useEffect, useRef } from "react";
import { swap } from "../../lib/nav";
import { Segments } from "../../ui/controls";

/** Splits a long settings page. The open part is in the address, so other screens can link to it. */
export function PageTabs<Part extends string>({
  section,
  label,
  parts,
  part,
  children,
}: {
  section: string;
  label: string;
  parts: readonly { value: Part; label: string }[];
  part: string | undefined;
  children: (part: Part) => ReactNode;
}) {
  const top = useRef<HTMLDivElement>(null);
  const shown = (parts.find(({ value }) => value === part) ?? parts[0])?.value as Part;
  const last = useRef(shown);
  useEffect(() => {
    if (last.current === shown) return;
    last.current = shown;
    top.current?.scrollIntoView({ block: "nearest" });
  }, [shown]);
  return (
    <>
      <div ref={top} className="mb-6">
        <Segments
          kind="tabs"
          label={label}
          value={shown}
          onChange={(value) => swap("settings", section, value)}
          options={parts}
        />
      </div>
      {children(shown)}
    </>
  );
}
