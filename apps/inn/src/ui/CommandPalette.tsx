import { Dialog as BDialog } from "@base-ui/react/dialog";
import {
  Compass,
  Library,
  MessageCircle,
  Palette,
  Plus,
  Puzzle,
  Search,
  Settings,
  UserRound,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ask, useQuery } from "../lib/engine";
import { go } from "../lib/nav";
import { useSettings } from "../lib/settings";
import { cx } from "./controls";
import { useFeedback } from "./overlays";

type Entry = {
  id: string;
  group: "Actions" | "Stories" | "Characters" | "Navigation";
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
};

/** Cmd+K / Ctrl+K quick switcher for jumping to stories, characters, or screens. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { attempt } = useFeedback();
  const showMature = useSettings()?.showMatureContent === true;

  const stories = useQuery("chats.list", open ? { archived: false, limit: 25 } : null, ["chats"]);
  const characters = useQuery("characters.list", open ? undefined : null, ["characters"]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((was) => {
          const next = !was;
          if (next) {
            setQuery("");
            setActive(0);
          }
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const entries = useMemo<Entry[]>(() => {
    const close = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };
    const base: Entry[] = [
      {
        id: "act-new-char",
        group: "Actions",
        label: "Create new character",
        hint: "Library",
        icon: <Plus className="size-4" />,
        run: close(() => go("library", "characters", "new")),
      },
      {
        id: "act-appearance",
        group: "Actions",
        label: "Customize appearance & chat style",
        hint: "Settings → Appearance",
        icon: <Palette className="size-4" />,
        run: close(() => go("settings", "appearance")),
      },
      {
        id: "nav-stories",
        group: "Navigation",
        label: "Stories",
        icon: <MessageCircle className="size-4" />,
        run: close(() => go("stories")),
      },
      {
        id: "nav-library",
        group: "Navigation",
        label: "Library",
        icon: <Library className="size-4" />,
        run: close(() => go("library", "characters")),
      },
      {
        id: "nav-discover",
        group: "Navigation",
        label: "Discover",
        icon: <Compass className="size-4" />,
        run: close(() => go("discover")),
      },
      {
        id: "nav-addons",
        group: "Navigation",
        label: "Addons",
        icon: <Puzzle className="size-4" />,
        run: close(() => go("addons")),
      },
      {
        id: "nav-settings",
        group: "Navigation",
        label: "Settings",
        icon: <Settings className="size-4" />,
        run: close(() => go("settings")),
      },
    ];
    const storyItems: Entry[] = (stories.data?.chats ?? []).map((chat) => ({
      id: `story-${chat.id}`,
      group: "Stories",
      label: chat.title,
      hint: "Open story",
      icon: <MessageCircle className="size-4" />,
      run: close(() => go("story", chat.id)),
    }));
    const charItems: Entry[] = (characters.data ?? [])
      .filter((card) => showMature || !card.isNsfw)
      .map((card) => ({
        id: `char-${card.id}`,
        group: "Characters",
        label: card.name,
        hint: "Start a new story",
        icon: <UserRound className="size-4" />,
        run: close(() => {
          void attempt(async () => {
            const { id } = await ask("chats.create", { characterIds: [card.id] });
            go("story", id);
          });
        }),
      }));
    return [...storyItems, ...charItems, ...base];
  }, [stories.data, characters.data, attempt, showMature]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.slice(0, 14);
    return entries
      .filter(
        (entry) =>
          entry.label.toLowerCase().includes(q) ||
          entry.hint?.toLowerCase().includes(q) ||
          entry.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [entries, query]);

  const current = Math.min(active, Math.max(0, filtered.length - 1));

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current + 1) % Math.max(1, filtered.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (event.key === "Enter" && filtered[current]) {
      event.preventDefault();
      filtered[current].run();
    }
  };

  return (
    <BDialog.Root open={open} onOpenChange={setOpen}>
      <BDialog.Portal>
        <BDialog.Backdrop className="inn-backdrop fixed inset-0 z-50 bg-scrim" />
        <BDialog.Popup
          initialFocus={inputRef}
          className="inn-dialog fixed top-[16vh] left-1/2 z-50 flex max-h-[68dvh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-card border border-hairline bg-card shadow-[var(--shadow-float)] outline-none"
        >
          <BDialog.Title className="sr-only">Quick switcher</BDialog.Title>
          <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-2.5">
            <Search className="size-4 shrink-0 text-muted" aria-hidden />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Jump to a story, character, or setting…"
              aria-label="Quick switcher"
              className="min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-muted/65 outline-none"
            />
            <kbd className="hidden rounded-tail border border-hairline bg-surface px-1.5 py-0.5 font-mono text-tiny text-muted sm:inline">
              Esc
            </kbd>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <p className="px-3 py-8 text-center text-label text-muted">No matches found.</p>
            ) : (
              <div
                role="listbox"
                aria-label="Quick switcher results"
                className="flex flex-col gap-0.5"
              >
                {filtered.map((entry, index) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    aria-selected={index === current}
                    onMouseEnter={() => setActive(index)}
                    onClick={entry.run}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm transition-colors",
                      index === current ? "bg-accent text-text" : "text-text/90 hover:bg-accent/60",
                    )}
                  >
                    <span className="shrink-0 text-muted">{entry.icon}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{entry.label}</span>
                    {entry.hint && (
                      <span className="shrink-0 text-xs text-muted">{entry.hint}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </BDialog.Popup>
      </BDialog.Portal>
    </BDialog.Root>
  );
}
