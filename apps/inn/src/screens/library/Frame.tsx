import { Upload } from "lucide-react";
import type { ReactNode } from "react";
import { href } from "../../lib/nav";
import { Button, cx } from "../../ui/controls";
import { Page } from "../../ui/layout";
import { useImport } from "./Importer";

export const SECTIONS = [
  { id: "characters", label: "Characters" },
  { id: "personas", label: "Personas" },
  { id: "presets", label: "Presets" },
  { id: "lorebooks", label: "Lorebooks" },
  { id: "texts", label: "Saved texts" },
] as const;
export type Route = { id: string | undefined; sub: string | undefined };
export type SectionId = (typeof SECTIONS)[number]["id"];

/** The Library page: title, switcher between shelves, Import, and whatever the shelf adds. */
export function Frame({
  section,
  actions,
  children,
}: {
  section: SectionId;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { pick, isBusy } = useImport();
  return (
    <Page
      title="Library"
      isWide
      actions={
        <>
          <Button look="quiet" onClick={pick} isBusy={isBusy}>
            <Upload className="size-4" aria-hidden />
            Import
          </Button>
          {actions}
        </>
      }
    >
      <nav
        aria-label="Library shelves"
        className="-mx-4 mb-4 flex gap-1 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0"
      >
        {SECTIONS.map(({ id, label }) => (
          <a
            key={id}
            href={href("library", id)}
            aria-current={id === section ? "page" : undefined}
            className={cx(
              "flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium transition md:min-h-9",
              id === section
                ? "bg-primary text-on-primary"
                : "bg-accent text-text hover:brightness-110",
            )}
          >
            {label}
          </a>
        ))}
      </nav>
      {children}
    </Page>
  );
}
