import type { ChatSummary } from "@thelazyinn/core";
import { Archive, FolderCog, MoreHorizontal, Pin, Search, Split, SquarePen, X } from "lucide-react";
import { useState } from "react";
import { useEngineEvent, useIsWide, useQuery } from "../../lib/engine";
import { go, swap } from "../../lib/nav";
import { askable, useSync } from "../../lib/sync";
import { BrandLockup } from "../../ui/brand";
import { Button, Chip, cx, IconButton, TextInput } from "../../ui/controls";
import { Guide } from "../../ui/Guide";
import { Island } from "../../ui/glass";
import { Avatar, EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { SlidingPill } from "../../ui/motion";
import { Menu } from "../../ui/overlays";
import { FirstStory, useHasNoStory } from "./FirstStory";
import { FoldersSheet } from "./FoldersSheet";
import { formatWhen, plainPreview } from "./format";
import { useDebounced, useLatest } from "./hooks";
import { NewStorySheet } from "./NewStorySheet";
import { storyHref, useStoryMenu } from "./useStoryMenu";

const PAGE = 40;
type Filter = { kind: "all" } | { kind: "folder"; id: string } | { kind: "archived" };

export function StoryList({ activeId }: { activeId?: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [limit, setLimit] = useState(PAGE);
  const [isNew, setNew] = useState(false);
  const [isFolders, setFolders] = useState(false);
  const isWide = useIsWide();
  const hasNoStory = useHasNoStory();
  const words = useDebounced(query.trim(), 250);
  const menu = useStoryMenu((id) => id === activeId && swap());

  const folders = useQuery("folders.list", undefined, ["folders"]);
  const list = useQuery(
    "chats.list",
    {
      archived: filter.kind === "archived",
      ...(filter.kind === "folder" && { folderId: filter.id }),
      limit,
    },
    ["chats", "cast", "folders", "messages"],
  );
  const found = useQuery("chats.search", words ? { query: words } : null, ["chats", "messages"]);
  useEngineEvent("turn", ({ stage }) => {
    if (stage === "ended" || stage === "preparing") void list.reload();
  });

  const shown = useLatest(list.data);
  // Beside an open list, the wide side of the page holds it.
  const isFirst = hasNoStory && !isWide && filter.kind === "all";
  const choose = (next: Filter) => {
    setFilter(next);
    setLimit(PAGE);
  };
  const isSame = (a: Filter, b: Filter) =>
    a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.id === b.id));
  const chips: { filter: Filter; label: string }[] = [
    { filter: { kind: "all" }, label: "All" },
    ...(folders.data ?? []).map((folder) => ({
      filter: { kind: "folder", id: folder.id } as Filter,
      label: folder.name,
    })),
    { filter: { kind: "archived" }, label: "Archived" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="inn-drag shrink-0 pt-[var(--inn-safe-top)] max-md:pr-[var(--inn-win-controls-right)] max-md:pl-[var(--inn-mac-controls-left)]">
        <div className="flex min-h-13 items-center gap-1 px-3.5 touch:min-h-15 touch:px-4">
          <h1 className="min-w-0 flex-1">
            <span className="sr-only">Stories</span>
            <BrandLockup iconSize={22} wordmarkClass="h-3.5" />
          </h1>
          <Island className="-mr-0.5">
            <Guide
              page="writing-a-story"
              about="Stories"
              className="size-9! pointer-fine:size-8!"
            />
            <IconButton label="Folders" size="sm" onClick={() => setFolders(true)}>
              <FolderCog />
            </IconButton>
            <IconButton
              label="New story"
              size="sm"
              data-tour="new-story"
              className="bg-primary/15 text-primary hover:bg-primary/25 hover:text-primary"
              onClick={() => setNew(true)}
            >
              <SquarePen />
            </IconButton>
          </Island>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 inn-over-bar [--over-bar:1rem]">
        <div className="relative px-1 pt-0.5 pb-2">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-[72%] text-muted touch:left-5 touch:size-4.5"
            aria-hidden
          />
          <TextInput
            type="search"
            aria-label="Search stories"
            placeholder="Search stories…"
            className="border-hairline bg-surface/80 pr-8 pl-8 pointer-fine:text-label touch:rounded-full touch:border-transparent touch:bg-fill touch:pr-11 touch:pl-11"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <IconButton
              label="Clear search"
              size="xs"
              className="absolute top-1.5 right-2 touch:top-3 touch:right-3"
              onClick={() => setQuery("")}
            >
              <X />
            </IconButton>
          )}
        </div>
        {!query && (
          <div
            role="toolbar"
            aria-label="Show"
            className="inn-scroll-x flex gap-1 px-1 pb-2 touch:gap-2"
          >
            {chips.map((chip) => (
              <Chip
                key={chip.filter.kind === "folder" ? chip.filter.id : chip.filter.kind}
                isOn={isSame(chip.filter, filter)}
                onClick={() => choose(chip.filter)}
              >
                {chip.label}
              </Chip>
            ))}
          </div>
        )}
        {query ? (
          <SearchResults found={found} isWaiting={query.trim() !== words} activeId={activeId} />
        ) : (
          <>
            {list.isLoading && !shown && <Loading />}
            {list.error && !shown && (
              <ErrorState error={list.error} onRetry={() => void list.reload()} />
            )}
            {isFirst && <FirstStory />}
            {shown?.chats.length === 0 && !isFirst && (
              <EmptyState
                title={filter.kind === "archived" ? "Nothing archived" : "No stories yet"}
                text={
                  filter.kind === "all"
                    ? "Start a chapter with a character from your library."
                    : "Stories you move here will show up in this list."
                }
                action={
                  filter.kind === "all" && (
                    <Button look="primary" size="sm" onClick={() => setNew(true)}>
                      New story
                    </Button>
                  )
                }
              />
            )}
            <ul className="isolate flex flex-col gap-0.5">
              {shown?.chats.map((chat) => (
                <StoryRow
                  key={chat.id}
                  chat={chat}
                  isActive={chat.id === activeId}
                  items={menu.items({ ...chat })}
                />
              ))}
            </ul>
            {shown?.hasMore && (
              <div className="flex justify-center py-3">
                <Button
                  look="quiet"
                  size="sm"
                  isBusy={list.isLoading}
                  onClick={() => setLimit((now) => now + PAGE)}
                >
                  Show more stories
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {menu.dialogs}
      <FoldersSheet isOpen={isFolders} onClose={() => setFolders(false)} />
      <NewStorySheet
        isOpen={isNew}
        folderId={filter.kind === "folder" ? filter.id : null}
        onClose={() => setNew(false)}
      />
    </div>
  );
}

function StoryRow({
  chat,
  isActive,
  items,
}: {
  chat: ChatSummary;
  isActive: boolean;
  items: Parameters<typeof Menu>[0]["items"];
}) {
  const isWaiting = askable(useSync()).some((c) => c.kind === "story" && c.id === chat.id);
  return (
    <li className="group relative">
      <a
        href={storyHref(chat.id)}
        aria-current={isActive ? "page" : undefined}
        className={cx(
          "flex min-h-14.5 items-center gap-2.5 rounded-control py-2 pr-9 pl-2 transition-[background-color]",
          !isActive && "hover:bg-accent/55 active:bg-accent",
        )}
      >
        {isActive && <SlidingPill layoutId="inn-story-list" className="-z-10 bg-primary/12" />}
        <AvatarStack avatars={chat.avatars} title={chat.title} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5">
            {isWaiting && (
              <Split className="size-3 shrink-0 text-primary" aria-label="Changed on two devices" />
            )}
            {chat.isPinned && <Pin className="size-3 shrink-0 text-primary" aria-label="Pinned" />}
            {chat.isArchived && (
              <Archive className="size-3 shrink-0 text-muted" aria-label="Archived" />
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
              {chat.title}
            </span>
            <time className="shrink-0 text-tiny text-muted/85 tabular-nums">
              {formatWhen(chat.lastActivityAt)}
            </time>
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            {chat.isReplying ? (
              <span className="inn-shimmer font-medium">Writing…</span>
            ) : (
              plainPreview(chat.preview) || "No messages yet"
            )}
          </span>
        </span>
      </a>
      <div className="absolute top-1/2 right-1.5 -translate-y-1/2 md:opacity-0 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:has-[[data-popup-open]]:opacity-100">
        <Menu items={items}>
          <IconButton label={`More for ${chat.title}`} size="xs">
            <MoreHorizontal />
          </IconButton>
        </Menu>
      </div>
    </li>
  );
}

function AvatarStack({ avatars, title }: { avatars: ChatSummary["avatars"]; title: string }) {
  const people = avatars.length > 0 ? avatars : [{ name: title, hash: null }];
  if (people.length === 1) {
    const first = people[0];
    return (
      <Portrait
        name={first?.name ?? title}
        hash={first?.hash}
        className="w-7.5"
        letterClassName="text-xs"
      />
    );
  }
  const numbered = people.slice(0, 2).map((person, index) => ({ person, id: String(index) }));
  return (
    <span className="flex shrink-0 items-center">
      {numbered.map(({ person, id }, index) => (
        <Avatar
          key={id}
          name={person.name}
          hash={person.hash}
          className={cx("size-8 text-xs ring-2 ring-sidebar", index > 0 && "-ml-3.5 size-7")}
        />
      ))}
    </span>
  );
}

function SearchResults({
  found,
  isWaiting,
  activeId,
}: {
  found: ReturnType<typeof useQuery<"chats.search">>;
  isWaiting: boolean;
  activeId?: string;
}) {
  const results = useLatest(found.data);
  if (found.error) return <ErrorState error={found.error} onRetry={() => void found.reload()} />;
  if (!results) return <Loading label="Searching" />;
  if (results.length === 0 && !isWaiting && !found.isLoading) {
    return <EmptyState title="Nothing found" text="Try other words, or fewer of them." />;
  }
  return (
    <ul className="flex flex-col gap-0.5" aria-label="Search results">
      {results.map((hit) => (
        <li key={`${hit.chatId}-${hit.messageId ?? "title"}`}>
          <button
            type="button"
            onClick={() => go("story", hit.chatId)}
            aria-current={hit.chatId === activeId ? "page" : undefined}
            className="flex min-h-13 w-full flex-col justify-center rounded-control px-3 py-2 text-left transition-colors hover:bg-accent/60 aria-[current=page]:bg-primary/12"
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{hit.title}</span>
              <time className="shrink-0 text-tiny text-muted tabular-nums">
                {formatWhen(hit.createdAt)}
              </time>
            </span>
            {hit.text && <span className="line-clamp-2 text-xs text-muted">{hit.text}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
