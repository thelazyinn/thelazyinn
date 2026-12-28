import type { Action, Tone } from "@thelazyinn/sdk";
import { ChevronUp, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { cx, IconButton } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { AddonView } from "./AddonView";
import { AddonIcon } from "./addonIcon";
import { useAddonList } from "./addonStore";
import { type Shown, useGlances } from "./Glance";
import {
  type Chip,
  chipsOf,
  newlyOpened,
  pageAt,
  pagesOf,
  type StripPage,
  type Wanted,
} from "./stripLogic";
import { isUserTyping, WindowContent } from "./WindowContent";
import { markSeen, seenSerial, stripSlot, useStoryWindows } from "./windowSlots";

const FRAME_HEIGHT = 320;

const DOT: Record<Tone, string> = {
  accent: "bg-muted",
  good: "bg-primary",
  warning: "bg-dialogue",
  danger: "bg-danger",
};

function ChipText({ chip }: { chip: Chip }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      {chip.share !== undefined ? (
        <span aria-hidden className="h-1 w-6 overflow-hidden rounded-full bg-line">
          <span
            className={cx("block h-full rounded-full", DOT[chip.tone ?? "good"])}
            style={{ width: `${chip.share * 100}%` }}
          />
        </span>
      ) : (
        chip.value === undefined && (
          <span aria-hidden className={cx("size-1.5 rounded-full", DOT[chip.tone ?? "accent"])} />
        )
      )}
      <span className={chip.value === undefined ? "text-text" : undefined}>{chip.text}</span>
      {chip.value !== undefined && (
        <span className="font-medium text-text tabular-nums">{chip.value}</span>
      )}
    </span>
  );
}

type Page = StripPage<Shown>;

function PageBody({
  page,
  chatId,
  reload,
}: {
  page: Page;
  chatId: string | null;
  reload: () => void;
}) {
  const { window: win, glance } = page;
  if (win) return <WindowContent win={win} height={win.height ?? FRAME_HEIGHT} />;
  if (!glance || !chatId) return null;
  if ("problem" in glance) return <p className="text-sm text-muted">{glance.problem}</p>;
  return (
    <AddonView
      addonId={glance.addonId}
      messageId={null}
      view={glance.view}
      onAction={async (action: Action) => {
        await ask("addons.partAction", {
          addonId: glance.addonId,
          partId: glance.partId,
          chatId,
          action,
        });
        reload();
      }}
    />
  );
}

/**
 * All the addons of a story on a phone, in one line above the message box: swipe from one to the
 * next, and press to unfold it in place. The story stays in sight and is never dimmed.
 */
export function AddonStrip({
  chatId = null,
  glances = [],
  reload = () => {},
}: {
  chatId?: string | null;
  glances?: readonly Shown[];
  reload?: () => void;
}) {
  const open = useStoryWindows();
  const { list } = useAddonList();
  const pages = pagesOf(open, glances);
  const [wanted, setWanted] = useState<Wanted>();
  const [isOpen, setOpen] = useState(false);
  /** Kept in the page once shown, so a drawing goes on where it was after a swipe or a fold. */
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  const box = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  /** The finger is moving the line already, so it must not be moved again. */
  const isSwiped = useRef(false);
  const unfolded = useRef<string>(undefined);
  const bodyId = useId();
  const index = pageAt(pages, wanted);
  const page = pages[index];
  const key = page?.key;

  const windowKey = page?.window?.key;

  const show = (next: Page) => {
    setWanted({ key: next.key, addonId: next.addonId });
    setVisited((all) => (all.has(next.key) ? all : new Set([...all, next.key])));
  };

  // However the window on this page was closed, nothing else takes its place unfolded.
  useEffect(() => {
    const last = unfolded.current;
    if (last && open.every((win) => win.key !== last)) setOpen(false);
    unfolded.current = windowKey;
  }, [open, windowKey]);

  useEffect(() => {
    const newest = newlyOpened(open, seenSerial());
    markSeen(open);
    if (!newest) return;
    setWanted({ key: newest.key, addonId: newest.addonId });
    setVisited((all) => new Set([...all, newest.key]));
    if (!isUserTyping()) setOpen(true);
  }, [open]);

  // Follows the page when the app chose it, or when one before it came or went.
  useEffect(() => {
    const line = track.current;
    if (isSwiped.current) {
      isSwiped.current = false;
      return;
    }
    if (!line || key === undefined) return;
    const left = index * line.clientWidth;
    if (Math.abs(line.scrollLeft - left) > 1) line.scrollTo({ left, behavior: "instant" });
  }, [index, key]);

  // The keyboard takes the space the strip would unfold in.
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (!box.current?.contains(event.target as Node) && isUserTyping()) setOpen(false);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);

  if (!page) return null;
  const hasMany = pages.length > 1;
  const next = pages[(index + 1) % pages.length];
  const win = page.window;

  return (
    <Glass
      plain="border border-line-soft bg-card shadow-[var(--shadow-composer)]"
      className="mb-2 rounded-card"
    >
      <section
        ref={box}
        aria-label="Addons in this story"
        className="overflow-hidden rounded-card font-sans"
      >
        <div
          id={bodyId}
          inert={!isOpen}
          className={cx(
            "grid transition-[grid-template-rows] duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
            isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="max-h-[min(46dvh,26rem)] overflow-y-auto overscroll-contain border-b border-hairline px-3.5 py-3">
              {pages.map(
                (one) =>
                  (visited.has(one.key) || (isOpen && one.key === key)) && (
                    <div key={one.key} hidden={one.key !== key}>
                      <PageBody page={one} chatId={chatId} reload={reload} />
                    </div>
                  ),
              )}
            </div>
          </div>
        </div>
        <div className="flex h-11 items-center pr-1">
          <div
            ref={track}
            className="flex h-full min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            onScroll={(event) => {
              const line = event.currentTarget;
              const at = pages[Math.round(line.scrollLeft / Math.max(1, line.clientWidth))];
              if (!at || at.key === key) return;
              isSwiped.current = true;
              if (isOpen) show(at);
              else setWanted({ key: at.key, addonId: at.addonId });
            }}
          >
            {pages.map((one) => {
              const { glance } = one;
              const title = one.window?.title ?? glance?.title ?? "";
              const icon =
                glance?.icon ?? list?.find((addon) => addon.id === one.addonId)?.manifest.icon;
              const chips = glance && "view" in glance ? chipsOf(glance.view) : [];
              return (
                <button
                  key={one.key}
                  type="button"
                  aria-expanded={isOpen && one.key === key}
                  aria-controls={bodyId}
                  tabIndex={one.key === key ? 0 : -1}
                  onClick={() => {
                    show(one);
                    setOpen((was) => !was);
                  }}
                  className="flex h-full w-full shrink-0 snap-start snap-always items-center gap-2 overflow-hidden pl-3.5 text-left text-xs text-muted [&_svg]:size-4 [&_svg]:shrink-0"
                >
                  <AddonIcon icon={icon} />
                  <span
                    className={cx(
                      "text-label font-semibold text-text",
                      chips.length > 0 && !isOpen ? "max-w-[45%] shrink-0 truncate" : "truncate",
                    )}
                  >
                    {title}
                  </span>
                  {!isOpen && chips.length > 0 && (
                    <span className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden [mask-image:linear-gradient(to_right,black_calc(100%-1.25rem),transparent)]">
                      {chips.map((chip, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: values have no ids
                        <ChipText key={i} chip={chip} />
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {hasMany && next && (
            <button
              type="button"
              aria-label={`Next addon (${index + 1} of ${pages.length})`}
              onClick={() => (isOpen ? show(next) : setWanted(next))}
              className="flex h-full shrink-0 items-center gap-1 px-2"
            >
              {pages.map((one) => (
                <span
                  key={one.key}
                  aria-hidden
                  className={cx(
                    "size-1.5 rounded-full transition-colors",
                    one.key === key ? "bg-primary" : "bg-line",
                  )}
                />
              ))}
            </button>
          )}
          {isOpen && win && (
            <IconButton
              label={`Close ${win.title}`}
              size="sm"
              onClick={() => {
                setOpen(false);
                void ask("addons.closeWindow", { addonId: win.addonId, id: win.id });
              }}
            >
              <X />
            </IconButton>
          )}
          <IconButton
            label={isOpen ? "Fold" : "Unfold"}
            size="sm"
            onClick={() => {
              show(page);
              setOpen(!isOpen);
            }}
          >
            <ChevronUp
              className={cx(
                "transition-transform duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
                isOpen && "rotate-180",
              )}
            />
          </IconButton>
        </div>
      </section>
    </Glass>
  );
}

/** Stands above the message box, with the glances of the open story. */
export function AddonStripInStory() {
  const { chatId, shown, reload } = useGlances();
  return (
    <div ref={stripSlot}>
      <AddonStrip key={chatId} chatId={chatId} glances={shown} reload={reload} />
    </div>
  );
}
