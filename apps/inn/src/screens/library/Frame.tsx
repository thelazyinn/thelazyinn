import { Upload } from "lucide-react";
import * as m from "motion/react-m";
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

/** The Library page: aligned header, calm underline shelf tabs with mobile scroll fade, and actions. */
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
          <Button look="quiet" size="sm" onClick={pick} isBusy={isBusy}>
            <Upload aria-hidden />
            Import
          </Button>
          {actions}
        </>
      }
    >
      <nav
        aria-label="Library shelves"
        className="inn-scroll-x -mx-4 mb-5 flex gap-1 border-b border-hairline px-4 md:mx-0 md:px-0"
      >
        {SECTIONS.map(({ id, label }) => {
          const isCurrent = id === section;
          return (
            <a
              key={id}
              href={href("library", id)}
              aria-current={isCurrent ? "page" : undefined}
              className={cx(
                "relative flex min-h-10 shrink-0 items-center px-3 pb-2 text-[13.5px] font-medium transition-colors md:min-h-9",
                isCurrent ? "text-text" : "text-muted hover:text-text",
              )}
            >
              {label}
              {isCurrent && (
                <m.span
                  layoutId="library-tab-underline"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary"
                  aria-hidden
                />
              )}
            </a>
          );
        })}
      </nav>
      {children}
    </Page>
  );
}
