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
  SlidersHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { useIsWide } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { cx } from "../../ui/controls";
import { Page } from "../../ui/layout";
import { AddonsSection } from "../addons/AddonsSection";
import { AboutSection } from "./AboutSection";
import { AppearanceSection } from "./AppearanceSection";
import { AppSection } from "./AppSection";
import { BackupSection } from "./BackupSection";
import { ConnectionsSection } from "./ConnectionsSection";
import { ModelsSection } from "./ModelsSection";
import { useReplyNotices } from "./notices";
import { UsageSection } from "./UsageSection";
import { WritingSection } from "./WritingSection";

export { useReplyNotices, useStartupUpdateCheck } from "./notices";

const SECTIONS = [
  { id: "connections", label: "Connections", hint: "AI services and keys", icon: Plug },
  { id: "models", label: "Models", hint: "Which AI writes, and how", icon: Brain },
  { id: "appearance", label: "Appearance", hint: "Themes, fonts and text size", icon: Palette },
  { id: "writing", label: "Writing", hint: "Titles and hidden instructions", icon: PenLine },
  { id: "addons", label: "Addons", hint: "Extras for your stories", icon: Puzzle },
  { id: "usage", label: "Usage", hint: "What the AI costs", icon: Coins },
  { id: "backup", label: "Backup", hint: "Save and restore everything", icon: ArchiveRestore },
  { id: "app", label: "This app", hint: "Notifications, updates, space", icon: SlidersHorizontal },
  { id: "about", label: "About", hint: "Version, rules and privacy", icon: Info },
] as const;

type Props = { path: string[]; onReplaced: (result: StartResult) => void };

export function SettingsScreen({ path, onReplaced }: Props) {
  useReplyNotices();
  const isWide = useIsWide();
  const [name, ...rest] = path;
  const current = SECTIONS.find((section) => section.id === name);
  const shown = current ?? (isWide ? SECTIONS[0] : undefined);

  const list = (
    <nav aria-label="Settings" className="flex flex-col gap-1">
      {SECTIONS.map(({ id, label, hint, icon: Icon }) => (
        <a
          key={id}
          href={href("settings", id)}
          aria-current={shown?.id === id ? "page" : undefined}
          className={cx(
            "flex min-h-14 items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-accent",
            shown?.id === id && isWide && "bg-accent",
          )}
        >
          <Icon className="size-5 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{label}</span>
            <span className="block truncate text-xs text-muted">{hint}</span>
          </span>
        </a>
      ))}
    </nav>
  );

  if (!isWide) {
    return shown ? (
      <Page title={shown.label} onBack={() => go("settings")}>
        {body(shown.id, rest, onReplaced)}
      </Page>
    ) : (
      <Page title="Settings">{list}</Page>
    );
  }
  return (
    <Page title="Settings" isWide>
      <div className="grid grid-cols-[15rem_minmax(0,1fr)] items-start gap-8">
        <div className="sticky top-0">{list}</div>
        <div className="min-w-0 max-w-2xl">
          {shown && <h2 className="mb-4 px-1 text-xl font-semibold">{shown.label}</h2>}
          {shown && body(shown.id, rest, onReplaced)}
        </div>
      </div>
    </Page>
  );
}

function body(
  id: (typeof SECTIONS)[number]["id"],
  rest: string[],
  onReplaced: (result: StartResult) => void,
): ReactNode {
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
    case "backup":
      return <BackupSection onReplaced={onReplaced} />;
    case "app":
      return <AppSection />;
    case "about":
      return <AboutSection />;
  }
}
