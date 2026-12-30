import { Upload } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import type { GuidePage } from "../../lib/guidePages";
import { href, swap } from "../../lib/nav";
import { useTabSwipe } from "../../lib/useTabSwipe";
import { Button, cx, TAB_BAR, Tab } from "../../ui/controls";
import { Page } from "../../ui/layout";
import { glide } from "../../ui/timing";
import { Tip } from "../tour/Tip";
import { useImport } from "./Importer";

const GUIDES: Record<SectionId, GuidePage> = {
  characters: "characters-and-personas",
  personas: "characters-and-personas",
  presets: "presets",
  lorebooks: "lorebooks",
};

export const SECTIONS = [
  { id: "characters", label: "Characters", short: "Characters" },
  { id: "personas", label: "Personas", short: "Personas" },
  { id: "presets", label: "Presets", short: "Presets" },
  { id: "lorebooks", label: "Lorebooks", short: "Lore" },
] as const;
const SECTION_IDS = SECTIONS.map((s) => s.id);
export type Route = { id: string | undefined; sub: string | undefined };
export type SectionId = (typeof SECTIONS)[number]["id"];

/** The Library page: aligned header, calm underline shelf tabs with mobile scroll fade, and actions. */
export function Frame({
  section,
  actions,
  showImport = true,
  children,
}: {
  section: SectionId;
  actions?: ReactNode;
  showImport?: boolean;
  children: ReactNode;
}) {
  const { pick, isBusy } = useImport();
  const navRef = useRef<HTMLElement>(null);
  const swipe = useTabSwipe(SECTION_IDS, section, (next) => swap("library", next));

  useEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>(
      `[data-tab="${CSS.escape(section)}"]`,
    );
    active?.scrollIntoView({ behavior: glide(), block: "nearest", inline: "nearest" });
  }, [section]);

  return (
    <Page
      title="Library"
      guide={GUIDES[section]}
      isWide
      actions={
        showImport || actions ? (
          <>
            {showImport && (
              <Button look="quiet" size="sm" onClick={pick} isBusy={isBusy}>
                <Upload aria-hidden />
                Import
              </Button>
            )}
            {actions}
          </>
        ) : undefined
      }
    >
      <div {...swipe} className="min-h-[60dvh]">
        <nav
          ref={navRef}
          aria-label="Library shelves"
          data-tour="shelves"
          className={cx(TAB_BAR, "mb-6 overflow-x-auto [scrollbar-width:none]")}
        >
          {SECTIONS.map(({ id, label, short }) => {
            const isCurrent = id === section;
            return (
              <Tab
                key={id}
                layoutId="library-tab-underline"
                isCurrent={isCurrent}
                href={href("library", id)}
                data-tab={id}
                aria-current={isCurrent ? "page" : undefined}
              >
                <span className="max-md:hidden">{label}</span>
                <span className="md:hidden">{short}</span>
              </Tab>
            );
          })}
        </nav>
        {section !== "characters" && <Tip key={section} id={section} />}
        {children}
      </div>
    </Page>
  );
}
