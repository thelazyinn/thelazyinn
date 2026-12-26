import type { StartResult } from "@thelazyinn/core";
import {
  ArchiveRestore,
  Brain,
  Coins,
  Info,
  Palette,
  PenLine,
  Plug,
  Puzzle,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { useIsWide } from "../../lib/engine";
import type { GuidePage } from "../../lib/guidePages";
import { go, href } from "../../lib/nav";
import { SHOW_SYNC } from "../../lib/sync";
import { cx } from "../../ui/controls";
import { Guide } from "../../ui/Guide";
import { Page } from "../../ui/layout";
import { SlidingPill } from "../../ui/motion";
import { AddonsSection } from "../addons/AddonsSection";
import { SyncSection } from "../sync/SyncSection";
import { AboutSection } from "./AboutSection";
import { AppearanceSection } from "./AppearanceSection";
import { AppSection } from "./AppSection";
import { BackupSection } from "./BackupSection";
import { ConnectionsSection } from "./ConnectionsSection";
import { ModelsSection } from "./ModelsSection";
import { UsageSection } from "./UsageSection";
import { WritingSection } from "./WritingSection";

type SectionId =
  | "connections"
  | "models"
  | "appearance"
  | "writing"
  | "addons"
  | "usage"
  | "sync"
  | "backup"
  | "app"
  | "about";

/** The page of the online guide about each section. */
const GUIDES: Record<SectionId, GuidePage> = {
  connections: "connecting-ai",
  models: "models",
  writing: "presets",
  usage: "usage",
  appearance: "appearance",
  addons: "using-addons",
  sync: "sync",
  backup: "backups-and-devices",
  app: "troubleshooting",
  about: "getting-started",
};

type SectionEntry = {
  id: SectionId;
  label: string;
  hint: string;
  icon: typeof Plug;
};

const GROUPS: readonly { title: string; items: readonly SectionEntry[] }[] = [
  {
    title: "AI & writing",
    items: [
      { id: "connections", label: "Connections", hint: "AI services and keys", icon: Plug },
      { id: "models", label: "Models", hint: "Every AI the app uses, in one place", icon: Brain },
      { id: "writing", label: "Writing", hint: "Titles and hidden instructions", icon: PenLine },
      { id: "usage", label: "Usage", hint: "What the AI costs", icon: Coins },
    ],
  },
  {
    title: "Sanctuary",
    items: [
      {
        id: "appearance",
        label: "Appearance",
        hint: "Chat style, themes & fonts",
        icon: Palette,
      },
      { id: "addons", label: "Addons", hint: "Extras for your stories", icon: Puzzle },
    ],
  },
  {
    title: "Data & app",
    items: [
      ...(SHOW_SYNC
        ? [
            {
              id: "sync" as const,
              label: "Sync",
              hint: "Your stories on your other devices",
              icon: RefreshCw,
            },
          ]
        : []),
      {
        id: "backup",
        label: "Backup",
        hint: "Save and restore everything",
        icon: ArchiveRestore,
      },
      {
        id: "app",
        label: "This app",
        hint: "Notifications, updates, space",
        icon: SlidersHorizontal,
      },
      { id: "about", label: "About", hint: "Version, rules and privacy", icon: Info },
    ],
  },
];

const ALL_SECTIONS: readonly SectionEntry[] = GROUPS.flatMap((group) => group.items);
type Props = { path: string[]; onReplaced: (result: StartResult) => void };

export function SettingsScreen({ path, onReplaced }: Props) {
  const isWide = useIsWide();
  const [name, ...rest] = path;
  const current = ALL_SECTIONS.find((section) => section.id === name);
  const shown = current ?? (isWide ? ALL_SECTIONS[0] : undefined);

  const list = (
    <nav aria-label="Settings" className="isolate flex flex-col gap-6">
      {GROUPS.map((group) => (
        <div key={group.title} className="flex flex-col gap-0.5">
          <p className="mb-1 px-2.5 text-xs font-medium text-muted">{group.title}</p>
          {group.items.map(({ id, label, hint, icon: Icon }) => {
            const isSelected = shown?.id === id && isWide;
            return (
              <a
                key={id}
                href={id === "addons" ? href("addons") : href("settings", id)}
                aria-current={shown?.id === id ? "page" : undefined}
                className={cx(
                  "relative flex min-h-12 items-center gap-3 rounded-xl px-2.5 py-2 transition-[background-color,color] duration-150 md:min-h-11",
                  !isSelected && "hover:bg-accent/65 active:bg-accent",
                )}
              >
                {isSelected && (
                  <SlidingPill
                    layoutId="inn-settings-list"
                    className="-z-10 rounded-xl bg-primary/12"
                  />
                )}
                <Icon
                  className={cx("size-[18px] shrink-0", isSelected ? "text-primary" : "text-muted")}
                  aria-hidden
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-text">{label}</span>
                  <span className="block truncate text-xs text-muted">{hint}</span>
                </span>
              </a>
            );
          })}
        </div>
      ))}
    </nav>
  );

  if (!isWide) {
    return shown ? (
      <Page title={shown.label} guide={GUIDES[shown.id]} onBack={() => go("settings")}>
        {body(shown.id, rest, onReplaced)}
      </Page>
    ) : (
      <Page title="Settings">{list}</Page>
    );
  }
  return (
    <div className="flex h-full min-h-0 bg-bg">
      <aside
        aria-label="Settings navigation"
        className="flex h-full w-[16rem] shrink-0 flex-col border-r border-hairline bg-sidebar"
      >
        <header className="inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)]">
          <div className="flex min-h-13 items-center px-4">
            <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">{list}</div>
      </aside>
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        aria-label={shown?.label ?? "Settings"}
      >
        {shown && (
          <header className="inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)] pr-[var(--inn-win-controls-right)]">
            <div className="mx-auto flex min-h-13 w-full max-w-2xl items-center gap-3 px-6">
              <h2 className="shrink-0 text-base font-semibold tracking-tight text-text">
                {shown.label}
              </h2>
              <Guide page={GUIDES[shown.id]} about={shown.label} className="-ml-2" />
              <p className="min-w-0 truncate text-label text-muted">{shown.hint}</p>
            </div>
          </header>
        )}
        <div key={shown?.id} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto w-full max-w-2xl px-6 pt-5 pb-12">
            {shown && body(shown.id, rest, onReplaced)}
          </div>
        </div>
      </section>
    </div>
  );
}

function body(id: SectionId, rest: string[], onReplaced: (result: StartResult) => void): ReactNode {
  switch (id) {
    case "connections":
      return <ConnectionsSection />;
    case "models":
      return <ModelsSection />;
    case "appearance":
      return <AppearanceSection />;
    case "writing":
      return <WritingSection />;
    case "addons":
      return <AddonsSection path={rest} />;
    case "usage":
      return <UsageSection />;
    case "sync":
      return <SyncSection />;
    case "backup":
      return <BackupSection onReplaced={onReplaced} />;
    case "app":
      return <AppSection />;
    case "about":
      return <AboutSection />;
  }
}
